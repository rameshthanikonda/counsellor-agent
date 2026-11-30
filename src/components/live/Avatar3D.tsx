"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Visemes } from "@/lib/live/lipsync";
import type { LiveState } from "@/lib/live/session";

/**
 * Nova — a real-time 3D human presenter (female or male, following the chosen voice) built procedurally in
 * Three.js: no external model download, so it loads instantly and works offline. Framed head-and-shoulders like
 * a video call.
 *
 * Face rig: eyeballs with shader irises (pupils dilate while listening), cornea highlights, upper/lower eyelids
 * (blinks, squints), brows (raise / furrow / inner-raise), jaw-open and smile blendshapes on the head mesh, and fully parametric lips rebuilt every
 * frame from viseme weights (jaw, rounding, spread, closure, f/s) — teeth and tongue show through the opening via a
 * stencil mask. Body: hair, ears, neck, business clothes (blazer, shirt, tie for the male look), breathing and
 * head motion per state.
 */

export interface AvatarDrive {
  state: LiveState;
  /** viseme weights of the voice currently playing */
  visemes: () => Visemes;
  /** learner's microphone level 0..1 */
  micLevel: () => number;
  userSpeaking: () => boolean;
  /** emotion 0..1 each, from what is being said */
  emotion: () => { happy: number; concern: number; curious: number };
}

export type AvatarGender = "female" | "male";

/** Look per gender: skin, hair, lips, clothes, head shape. */
const LOOK = {
  female: { skin: "#c98f6d", hair: "#1c130e", lip: "#b05a63", suit: "#2e2e34", shirt: "#f5f5f4", tie: null as string | null, jawTaper: 0.15, head: [0.82, 1.02, 0.93], shoulders: 1.38 },
  male: { skin: "#b67c5b", hair: "#15100c", lip: "#9c6559", suit: "#26262b", shirt: "#f5f5f4", tie: "#5a1d27" as string | null, jawTaper: 0.05, head: [0.86, 1.02, 0.95], shoulders: 1.6 },
};

const LIP_SEG = 44;
const LIP_RING = 12;

function lipGeometry() {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array((LIP_SEG + 1) * (LIP_RING + 1) * 3);
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  const idx: number[] = [];
  for (let i = 0; i < LIP_SEG; i++)
    for (let j = 0; j < LIP_RING; j++) {
      const a = i * (LIP_RING + 1) + j;
      const b = (i + 1) * (LIP_RING + 1) + j;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  g.setIndex(idx);
  return g;
}

function openingGeometry() {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array((LIP_SEG + 1) * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const idx: number[] = [];
  for (let i = 0; i < LIP_SEG; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  g.setIndex(idx);
  return g;
}

interface MouthShape {
  halfW: number;
  upperY: (t: number) => number;
  lowerY: (t: number) => number;
  z: (t: number) => number;
  upperTh: number;
  lowerTh: number;
}

function writeLip(g: THREE.BufferGeometry, m: MouthShape, upper: boolean) {
  const pos = g.attributes.position.array as Float32Array;
  let k = 0;
  for (let i = 0; i <= LIP_SEG; i++) {
    const t = (i / LIP_SEG) * 2 - 1;
    const taper = Math.max(0.12, Math.pow(1 - t * t, 0.45));
    const ry = (upper ? m.upperTh : m.lowerTh) * taper;
    const rz = ry * 0.85;
    const cx = t * m.halfW;
    const cy = upper ? m.upperY(t) : m.lowerY(t);
    const cz = m.z(t);
    for (let j = 0; j <= LIP_RING; j++) {
      const a = (j / LIP_RING) * Math.PI * 2;
      pos[k++] = cx;
      pos[k++] = cy + Math.cos(a) * ry;
      pos[k++] = cz + Math.sin(a) * rz;
    }
  }
  g.attributes.position.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
}

function writeOpening(g: THREE.BufferGeometry, m: MouthShape) {
  const pos = g.attributes.position.array as Float32Array;
  let k = 0;
  for (let i = 0; i <= LIP_SEG; i++) {
    const t = (i / LIP_SEG) * 2 - 1;
    const taper = Math.max(0.12, Math.pow(1 - t * t, 0.45));
    const top = m.upperY(t) - m.upperTh * taper * 0.55;
    let bottom = m.lowerY(t) + m.lowerTh * taper * 0.55;
    if (bottom > top) bottom = top;
    const x = t * m.halfW;
    const z = m.z(t) + 0.002;
    pos[k++] = x;
    pos[k++] = top;
    pos[k++] = z;
    pos[k++] = x;
    pos[k++] = bottom;
    pos[k++] = z;
  }
  g.attributes.position.needsUpdate = true;
  g.computeBoundingSphere();
}

const IRIS_R = 0.062;

function irisMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uA: { value: new THREE.Color("#7a4a28") },
      uB: { value: new THREE.Color("#2a160a") },
      uPupil: { value: 0.34 },
      uGlow: { value: 0.4 },
    },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 uA; uniform vec3 uB; uniform float uPupil; uniform float uGlow; varying vec3 vP;
      void main(){
        float r = length(vP.xy) / ${IRIS_R.toFixed(3)};
        float a = atan(vP.y, vP.x);
        vec3 c;
        if (r < uPupil) {
          c = vec3(0.004, 0.006, 0.012);
        } else {
          float s = 0.5 + 0.5 * sin(a * 41.0 + sin(a * 9.0) * 2.2) * cos(a * 13.0);
          float k = smoothstep(uPupil, 1.0, r);
          c = mix(uA * 1.15, uB, k * 0.85);
          c *= 0.72 + 0.42 * s;
          c += uA * uGlow * (1.0 - k) * 0.55;
          c = mix(c, vec3(0.01, 0.015, 0.04), smoothstep(0.80, 1.0, r));
          c = mix(c, vec3(0.0), smoothstep(uPupil, uPupil + 0.04, r) < 1.0 ? 0.6 * (1.0 - smoothstep(uPupil, uPupil + 0.04, r)) : 0.0);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

const smooth = (cur: number, tgt: number, rate: number, dt: number) => cur + (tgt - cur) * (1 - Math.exp(-rate * dt));
const wave = (t: number, a: number, b: number, c: number) => Math.sin(t * a) * 0.5 + Math.sin(t * b + 1.3) * 0.3 + Math.sin(t * c + 2.1) * 0.2;

export default function Avatar3D({
  drive,
  compact = false,
  gender = "female",
  className = "",
}: {
  drive: React.RefObject<AvatarDrive>;
  compact?: boolean;
  gender?: AvatarGender;
  className?: string;
  onFail?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const compactRef = useRef(compact);
  useEffect(() => {
    compactRef.current = compact;
  }, [compact]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true, powerPreference: "high-performance" });
    } catch {
      host.dataset.webgl = "unavailable";
      return;
    }
    const mobile = window.matchMedia("(max-width: 640px)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.setAttribute("aria-hidden", "true");

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.45;

    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);

    const L = LOOK[gender];
    const male = gender === "male";

    // ---------- lights: soft studio, like a well-lit video call ----------
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3f3f46, 0.65));
    const key = new THREE.DirectionalLight(0xfff1e4, 2.3);
    key.position.set(2.2, 2.8, 4.8);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xf2f2f2, 0.85);
    fill.position.set(-3.5, 0.6, 3);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 1.4);
    rim.position.set(0.5, 3, -3.5);
    scene.add(rim);

    // ---------- materials ----------
    const skin = new THREE.MeshPhysicalMaterial({ color: L.skin, roughness: 0.6, metalness: 0, sheen: 0.45, sheenRoughness: 0.55, sheenColor: new THREE.Color("#ff9a7a"), clearcoat: 0.06, clearcoatRoughness: 0.6 });
    const hairMat = new THREE.MeshPhysicalMaterial({ color: L.hair, roughness: 0.72, metalness: 0, sheen: 0.7, sheenRoughness: 0.35, sheenColor: new THREE.Color("#6b4a35") });
    const suitMat = new THREE.MeshStandardMaterial({ color: L.suit, roughness: 0.86 });
    const lapelMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(L.suit).multiplyScalar(1.12), roughness: 0.8 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: L.shirt, roughness: 0.7 });
    const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color(L.skin).multiplyScalar(0.55), roughness: 0.8 });
    const browMat = new THREE.MeshStandardMaterial({ color: L.hair, roughness: 0.85, side: THREE.DoubleSide });
    const lipMat = new THREE.MeshPhysicalMaterial({ color: L.lip, roughness: 0.45, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.35, side: THREE.DoubleSide });
    const scleraMat = new THREE.MeshPhysicalMaterial({ color: "#f1ede8", roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 });
    const corneaMat = new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.02, metalness: 0, transparent: true, opacity: 0.16, clearcoat: 1, depthWrite: false });
    const lidMat = skin.clone();
    lidMat.side = THREE.DoubleSide;
    const lashMat = new THREE.MeshStandardMaterial({ color: "#0d0907", roughness: 0.7 });

    // ---------- body: shoulders in a blazer, shirt, (tie) ----------
    const root = new THREE.Group();
    scene.add(root);
    const torso = new THREE.Group();
    torso.position.y = -1.9;
    root.add(torso);
    const TS = new THREE.Vector3(L.shoulders * 1.08, 0.62, 0.74);
    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(1, 72, 40), suitMat);
    shoulders.scale.copy(TS);
    torso.add(shoulders);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(TS.x * 0.97, TS.x * 0.9, 2.4, 64, 1, true), suitMat);
    body.scale.z = TS.z / TS.x;
    body.position.y = -1.2;
    torso.add(body);
    shoulders.updateMatrixWorld(true);
    // the shirt shows in a V between the lapels
    root.updateMatrixWorld(true);
    const tRay = new THREE.Raycaster();
    const onChest = (x: number, y: number) => {
      tRay.set(new THREE.Vector3(x, torso.position.y + y, 6), new THREE.Vector3(0, 0, -1));
      const hit = tRay.intersectObject(shoulders, false)[0];
      const n = hit?.face ? hit.face.normal.clone().transformDirection(shoulders.matrixWorld) : new THREE.Vector3(0, 0, 1);
      return { z: hit ? hit.point.z : 0.6, n };
    };
    {
      const v = new THREE.Shape();
      v.moveTo(-0.3, 0.42);
      v.lineTo(0.3, 0.42);
      v.lineTo(0, -0.42);
      v.closePath();
      const sc = onChest(0, 0.3);
      const shirt = new THREE.Mesh(new THREE.ShapeGeometry(v), shirtMat);
      shirt.position.set(0, 0.3, sc.z + 0.004);
      shirt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), sc.n);
      torso.add(shirt);
    }
    for (const s of [-1, 1]) {
      const c = onChest(s * 0.19, 0.12);
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.95, 0.035), lapelMat);
      lapel.position.set(s * 0.19, 0.12, c.z + 0.012);
      lapel.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), c.n);
      lapel.rotateZ(-s * 0.38);
      torso.add(lapel);
      // shirt collar points
      const cc = onChest(s * 0.12, 0.6);
      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.2, 0.025), shirtMat);
      collar.position.set(s * 0.12, 0.6, cc.z + 0.02);
      collar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), cc.n);
      collar.rotateZ(-s * 0.7);
      torso.add(collar);
    }
    if (L.tie) {
      const tieMat = new THREE.MeshStandardMaterial({ color: L.tie, roughness: 0.55 });
      const knotC = onChest(0, 0.6);
      const knot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 20, 12), tieMat);
      knot.scale.set(1, 0.9, 0.6);
      knot.position.set(0, 0.6, knotC.z + 0.03);
      torso.add(knot);
      const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.085, 0.75, 4, 1), tieMat);
      blade.scale.z = 0.25;
      const bc = onChest(0, 0.18);
      blade.position.set(0, 0.18, bc.z + 0.03);
      blade.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.atan2(bc.n.y, bc.n.z)));
      blade.rotateY(Math.PI / 4);
      torso.add(blade);
    } else {
      // a fine necklace on the blouse
      const nc = onChest(0, 0.5);
      const chain = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.006, 6, 64, Math.PI), new THREE.MeshStandardMaterial({ color: "#d8c08a", metalness: 0.9, roughness: 0.25 }));
      chain.rotation.set(-0.5, 0, Math.PI);
      chain.position.set(0, 0.66, nc.z - 0.03);
      torso.add(chain);
    }

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(male ? 0.31 : 0.26, male ? 0.36 : 0.3, 0.95, 40), skin);
    neck.position.y = -1.05;
    root.add(neck);
    const trap = new THREE.Mesh(new THREE.CylinderGeometry(male ? 0.4 : 0.34, L.shoulders * 0.95, 0.55, 48, 1, true), suitMat);
    trap.scale.z = 0.62;
    trap.position.y = -1.5;
    root.add(trap);

    // ---------- head ----------
    const head = new THREE.Group();
    root.add(head);
    // A sculpted head: wider cranium, tapering cheeks and a narrower chin, slightly flattened face.
    const SK = new THREE.Vector3(L.head[0], L.head[1], L.head[2]);
    const headGeo = new THREE.SphereGeometry(1, 128, 96);
    const ss = (e0: number, e1: number, x: number) => {
      const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
      return t * t * (3 - 2 * t);
    };
    const sculpt = (p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i);
        const y = p.getY(i);
        let z = p.getZ(i);
        const low = ss(0.05, -1, y); // 0 above the cheekbones → 1 at the chin
        x *= 1 - L.jawTaper * Math.pow(low, 1.3) + 0.03 * ss(0.1, 0.7, y);
        if (z > 0) z *= 1 - 0.07 * ss(0.2, 0.9, z) * (1 - low * 0.5);
        if (z > 0) z *= 1 + 0.05 * low * ss(0.3, 0.9, z); // chin comes forward a little
        p.setXYZ(i, x, y, z);
      }
    };
    {
      const p = headGeo.attributes.position;
      sculpt(p);
      // Blendshapes: 0 = jaw open (lower face drops), 1 = smile (cheeks lift)
      const jaw = new Float32Array(p.count * 3);
      const smileT = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const y = p.getY(i);
        const z = p.getZ(i);
        const front = ss(0.15, 0.55, z);
        const wJaw = ss(-0.43, -0.62, y) * front * (1 - ss(0.32, 0.62, Math.abs(x)));
        jaw[i * 3 + 1] = -0.085 * wJaw;
        jaw[i * 3 + 2] = -0.02 * wJaw;
        const cheek = Math.exp(-((Math.abs(x) - 0.42) ** 2) / 0.02 - ((y + 0.22) ** 2) / 0.03) * front;
        smileT[i * 3 + 1] = 0.035 * cheek;
        smileT[i * 3 + 2] = 0.02 * cheek;
      }
      headGeo.morphAttributes.position = [new THREE.BufferAttribute(jaw, 3), new THREE.BufferAttribute(smileT, 3)];
      headGeo.morphTargetsRelative = true;
      headGeo.computeVertexNormals();
    }
    const skull = new THREE.Mesh(headGeo, skin);
    skull.scale.copy(SK);
    skull.morphTargetInfluences = [0, 0];
    head.add(skull);
    skull.updateMatrixWorld(true);

    // place every feature exactly on the sculpted surface
    const ray = new THREE.Raycaster();
    const surf = (x: number, y: number) => {
      ray.set(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1));
      const hit = ray.intersectObject(skull, false)[0];
      const n = hit?.face ? hit.face.normal.clone().transformDirection(skull.matrixWorld) : new THREE.Vector3(0, 0, 1);
      return { z: hit ? hit.point.z : 0.9, n };
    };
    const faceTo = (o: THREE.Object3D, n: THREE.Vector3, k = 1) => o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1).lerp(n, k).normalize());

    // ears
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), skin);
      ear.scale.set(0.06, 0.17, 0.11);
      ear.position.set(s * SK.x * 0.97, 0.0, -0.06);
      ear.rotation.y = s * 0.35;
      head.add(ear);
    }

    // hair: a shell over the sculpted skull, thick where the hair grows and tucked inside elsewhere
    {
      const hg = new THREE.SphereGeometry(1, 128, 96);
      const p = hg.attributes.position;
      sculpt(p);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const y = p.getY(i);
        const z = p.getZ(i);
        const ax = Math.abs(x);
        // hairline height: high over the forehead, lower at the sides and back
        const front = ss(-0.35, 0.75, z);
        let line = male
          ? -0.45 + front * 1.05 + ss(0.5, 0.9, ax) * 0.2 * (1 - front) + front * 0.1 * ss(0.15, 0.42, ax) * (1 - ss(0.5, 0.8, ax))
          : -1.1 + front * (1.8 - 0.55 * ss(0.12, 0.62, ax));
        if (!male) line -= ss(0.45, 0.95, ax) * 0.7 * (1 - ss(0.55, 0.9, z)); // falls over the ears
        if (!male && z > 0.5) line -= 0.04 * Math.max(0, -x); // soft side sweep
        const k = ss(line - 0.05, line + 0.05, y);
        const thick = male ? 1.022 + 0.03 * ss(0.45, 1, y) : 1.045 + 0.05 * ss(0.2, 1, y) + 0.02 * ss(0.3, 0.9, ax);
        const f = 0.93 + (thick - 0.93) * k;
        p.setXYZ(i, x * f, y * f, z * f);
      }
      hg.computeVertexNormals();
      const hair = new THREE.Mesh(hg, hairMat);
      hair.scale.copy(SK);
      head.add(hair);
      if (!male) {
        // long hair: volume behind the head down to the shoulders, and two locks framing the face
        const back = new THREE.Mesh(new THREE.CapsuleGeometry(0.74, 1.1, 12, 32), hairMat);
        back.scale.set(1.15, 1, 0.55);
        back.position.set(0, -0.8, -0.38);
        head.add(back);
        for (const s of [-1, 1]) {
          const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.95, 10, 24), hairMat);
          lock.scale.set(1, 1, 0.7);
          lock.position.set(s * 0.74, -0.66, -0.06);
          lock.rotation.z = s * 0.08;
          head.add(lock);
        }
      }
    }

    // nose: a smooth bridge into a rounded tip with soft nostril wings
    {
      const tipS = surf(0, -0.16);
      const bridgeS = surf(0, 0.0);
      const bridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.2, 8, 16), skin);
      bridge.scale.set(1, 1, 0.8);
      bridge.position.set(0, -0.06, (bridgeS.z + tipS.z) / 2 - 0.01);
      bridge.rotation.x = -0.32;
      head.add(bridge);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.06, 24, 16), skin);
      tip.scale.set(1.05, 0.85, 0.8);
      tip.position.set(0, -0.165, tipS.z + 0.018);
      head.add(tip);
      for (const s of [-1, 1]) {
        const ala = new THREE.Mesh(new THREE.SphereGeometry(0.04, 20, 12), skin);
        ala.scale.set(1, 0.8, 0.8);
        ala.position.set(s * 0.058, -0.185, tipS.z - 0.012);
        head.add(ala);
      }
    }

    // eyes
    type Eye = { group: THREE.Group; ball: THREE.Group; upper: THREE.Group; lower: THREE.Group; iris: THREE.ShaderMaterial };
    const eyes: Eye[] = [];
    for (const s of [-1, 1]) {
      const es = surf(s * 0.29, 0.12);
      const group = new THREE.Group();
      group.position.set(s * 0.27, 0.12, es.z - 0.074);
      group.scale.setScalar(0.9);
      head.add(group);
      const socket = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), dark);
      socket.scale.set(0.15, 0.115, 0.03);
      socket.position.set(0, 0, 0.05);
      faceTo(socket, es.n, 0.8);
      group.add(socket);
      const ball = new THREE.Group();
      group.add(ball);
      ball.add(new THREE.Mesh(new THREE.SphereGeometry(0.115, 48, 32), scleraMat));
      const irisGeo = new THREE.SphereGeometry(0.1163, 48, 12, 0, Math.PI * 2, 0, Math.asin(IRIS_R / 0.1163));
      irisGeo.rotateX(Math.PI / 2);
      const iris = irisMaterial();
      ball.add(new THREE.Mesh(irisGeo, iris));
      const corneaGeo = new THREE.SphereGeometry(0.119, 48, 12, 0, Math.PI * 2, 0, 0.72);
      corneaGeo.rotateX(Math.PI / 2);
      ball.add(new THREE.Mesh(corneaGeo, corneaMat));
      const catch1 = new THREE.Mesh(new THREE.CircleGeometry(0.011, 16), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.75 }));
      catch1.position.set(-0.022, 0.026, 0.121);
      group.add(catch1);
      // eyelids: hemisphere shells rotating about the eye centre
      const mkLid = (top: boolean) => {
        const g = new THREE.Group();
        const geo = new THREE.SphereGeometry(0.124, 48, 16, 0, Math.PI * 2, top ? 0 : Math.PI / 2, Math.PI / 2);
        g.add(new THREE.Mesh(geo, lidMat));
        const lash = new THREE.Mesh(new THREE.TorusGeometry(0.1245, top ? (male ? 0.006 : 0.011) : 0.003, 6, 48, Math.PI), lashMat);
        lash.rotation.x = Math.PI / 2;
        g.add(lash);
        group.add(g);
        return g;
      };
      eyes.push({ group, ball, upper: mkLid(true), lower: mkLid(false), iris });
    }

    // brows
    const brows: THREE.Group[] = [];
    const browBase: { y: number; z: number }[] = [];
    for (const s of [-1, 1]) {
      const bs = surf(s * 0.29, 0.335);
      const g = new THREE.Group();
      g.position.set(s * 0.29, 0.335, bs.z + 0.004);
      g.rotation.y = Math.atan2(bs.n.x, bs.n.z);
      g.rotation.x = -Math.atan2(bs.n.y, bs.n.z) * 0.6;
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.115, -0.012, 0), new THREE.Vector3(0, 0.028, 0.008), new THREE.Vector3(0.115, -0.004, 0));
      const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, male ? 0.024 : 0.015, 10, false), browMat);
      m.scale.x = s; // mirror so the inner end is towards the nose
      g.add(m);
      head.add(g);
      brows.push(g);
      browBase.push({ y: 0.335, z: bs.z + 0.004 });
    }

    // mouth
    const ms = surf(0, -0.47);
    const mouth = new THREE.Group();
    mouth.position.set(0, -0.47, ms.z - 0.016);
    mouth.rotation.x = Math.min(0.45, Math.max(0.1, -Math.atan2(ms.n.y, ms.n.z) * 0.8));
    head.add(mouth);
    const upperLip = new THREE.Mesh(lipGeometry(), lipMat);
    const lowerLip = new THREE.Mesh(lipGeometry(), lipMat);
    upperLip.renderOrder = 6;
    lowerLip.renderOrder = 6;
    mouth.add(upperLip, lowerLip);
    const opening = new THREE.Mesh(
      openingGeometry(),
      new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: THREE.AlwaysStencilFunc,
        stencilZPass: THREE.ReplaceStencilOp,
      })
    );
    opening.renderOrder = 2;
    mouth.add(opening);
    const inMouth = (color: string, order: number, rough = 0.5) => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, depthTest: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc });
      return { m, order };
    };
    const back = inMouth("#14070c", 3, 1);
    const cavity = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.5), back.m);
    cavity.position.z = -0.1;
    cavity.renderOrder = 3;
    mouth.add(cavity);
    const tongueM = inMouth("#9c4558", 4, 0.55);
    const tongue = new THREE.Mesh(new THREE.SphereGeometry(0.1, 32, 16), tongueM.m);
    tongue.scale.set(1.05, 0.32, 0.8);
    tongue.renderOrder = 4;
    mouth.add(tongue);
    const teethGeo = () => {
      const g = new THREE.BoxGeometry(0.21, 0.045, 0.03, 24, 1, 1);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - p.getX(i) * p.getX(i) * 2.2);
      g.computeVertexNormals();
      return g;
    };
    const teethM = inMouth("#eef1f6", 5, 0.32);
    const upperTeeth = new THREE.Mesh(teethGeo(), teethM.m);
    const lowerTeeth = new THREE.Mesh(teethGeo(), teethM.m);
    upperTeeth.renderOrder = 5;
    lowerTeeth.renderOrder = 5;
    lowerTeeth.scale.set(0.9, 0.8, 1);
    mouth.add(upperTeeth, lowerTeeth);

    // ---------- sizing ----------
    let w = 0;
    let h = 0;
    const resize = () => {
      w = Math.max(1, host.clientWidth);
      h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    // pointer: the eyes follow the learner's cursor a little
    const pointer = { x: 0, y: 0 };
    const onPointer = (e: PointerEvent) => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onPointer, { passive: true });

    // ---------- animation state ----------
    const a = {
      yaw: 0, pitch: 0, roll: 0, gazeX: 0, gazeY: 0, sacX: 0, sacY: 0, nextSac: 0,
      blink: 0, nextBlink: 1.5, blinkT: -1, doubleBlink: false,
      jaw: 0, round: 0, wide: 0, closed: 0, fric: 0, smile: 0.15, browUp: 0, browIn: 0, browFurrow: 0, lowerLid: 0,
      pupil: 0.34, glow: 0.05, nod: 0, lastEnergy: 0, interruptT: 0, camZ: 7, camY: -0.5, lookY: -0.55,
    };
    let prevState: LiveState = "idle";
    const clock = new THREE.Clock();
    let raf = 0;
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(host);

    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden) {
        clock.getDelta();
        return;
      }
      const dt = Math.min(0.05, clock.getDelta());
      const t = clock.elapsedTime;
      const d = drive.current;
      const st = d?.state || "idle";
      if (st !== prevState) {
        if (st === "interrupted") a.interruptT = 0.6;
        if (Math.random() < 0.7) a.blinkT = 0; // people blink when attention shifts
        prevState = st;
      }
      a.interruptT = Math.max(0, a.interruptT - dt);
      const vis = d?.visemes() || { jaw: 0, round: 0, wide: 0, closed: 0, fric: 0, energy: 0 };
      const speaking = st === "speaking";
      const emo = d?.emotion() || { happy: 0, concern: 0, curious: 0 };
      const userTalking = d?.userSpeaking() || false;

      // ----- head motion targets -----
      let yawT = wave(t, 0.31, 0.17, 0.53) * 0.07;
      let pitchT = wave(t + 4, 0.23, 0.41, 0.13) * 0.035;
      let rollT = wave(t + 9, 0.19, 0.29, 0.37) * 0.025;
      let gx = pointer.x * 0.18;
      let gy = pointer.y * 0.1;
      if (st === "listening" || st === "interrupted") {
        rollT += 0.055;
        pitchT += 0.035;
        if (userTalking) pitchT += Math.max(0, Math.sin(t * 2.2)) * 0.025; // small "mm-hm" nods
      } else if (st === "processing" || st === "connecting" || st === "reconnecting") {
        pitchT -= 0.07;
        yawT += 0.1;
        gx = -0.32;
        gy = 0.32;
      } else if (speaking) {
        // emphasis: a small nod on syllable onsets
        const onset = Math.max(0, vis.energy - a.lastEnergy);
        a.nod = smooth(a.nod, onset * 1.6, 10, dt);
        pitchT += a.nod * 0.12 - 0.01;
        yawT += Math.sin(t * 0.9) * 0.05;
        gx *= 0.4;
        gy *= 0.4;
      } else if (st === "error") {
        pitchT += 0.1;
        gy = -0.25;
      } else if (st === "ended") {
        pitchT += 0.06;
      }
      a.lastEnergy = vis.energy;
      if (a.interruptT > 0) {
        pitchT -= 0.08 * (a.interruptT / 0.6);
      }
      a.yaw = smooth(a.yaw, yawT, 3, dt);
      a.pitch = smooth(a.pitch, pitchT, speaking ? 8 : 3, dt);
      a.roll = smooth(a.roll, rollT, 2.5, dt);
      head.rotation.set(a.pitch, a.yaw, a.roll);
      neck.rotation.set(a.pitch * 0.3, a.yaw * 0.3, a.roll * 0.3);
      const breath = Math.sin(t * 1.35);
      torso.scale.set(1 + breath * 0.004, 1 + breath * 0.01, 1 + breath * 0.006);
      head.position.y = breath * 0.008;

      // ----- eyes: gaze + saccades -----
      if (t > a.nextSac) {
        a.sacX = (Math.random() - 0.5) * 0.09;
        a.sacY = (Math.random() - 0.5) * 0.06;
        a.nextSac = t + 0.6 + Math.random() * 2.2;
      }
      a.gazeX = smooth(a.gazeX, gx + a.sacX, 22, dt);
      a.gazeY = smooth(a.gazeY, gy + a.sacY, 22, dt);
      for (const e of eyes) e.ball.rotation.set(-a.gazeY * 0.9, a.gazeX * 0.9, 0);
      a.pupil = smooth(a.pupil, st === "listening" ? 0.4 : speaking ? 0.33 : st === "processing" ? 0.3 : st === "error" ? 0.27 : 0.35, 2, dt);
      a.glow = 0.05;
      for (const e of eyes) {
        e.iris.uniforms.uPupil.value = a.pupil;
        e.iris.uniforms.uGlow.value = a.glow;
      }

      // ----- blinking -----
      if (a.blinkT < 0 && t > a.nextBlink) {
        a.blinkT = 0;
        a.doubleBlink = Math.random() < 0.15;
      }
      if (a.blinkT >= 0) {
        a.blinkT += dt;
        const dur = 0.16;
        const p = a.blinkT / dur;
        a.blink = p < 0.45 ? p / 0.45 : Math.max(0, 1 - (p - 0.45) / 0.55);
        if (a.blinkT > dur) {
          a.blink = 0;
          a.blinkT = -1;
          a.nextBlink = a.doubleBlink ? t + 0.12 : t + 2.2 + Math.random() * 3.8;
          a.doubleBlink = false;
        }
      }

      // ----- expression -----
      const happy = emo.happy;
      const concern = Math.max(emo.concern, st === "error" ? 0.6 : 0);
      const curious = Math.max(emo.curious, st === "processing" ? 0.5 : 0);
      a.smile = smooth(a.smile, 0.18 + happy * 0.75 - concern * 0.35 + (st === "listening" ? 0.08 : 0), 3, dt);
      a.browUp = smooth(a.browUp, happy * 0.35 + curious * 0.45 + (a.interruptT > 0 ? 0.8 : 0) + (st === "listening" && userTalking ? 0.15 : 0), 5, dt);
      a.browIn = smooth(a.browIn, concern * 0.8, 4, dt);
      a.browFurrow = smooth(a.browFurrow, st === "processing" ? 0.4 : 0, 4, dt);
      a.lowerLid = smooth(a.lowerLid, happy * 0.55 + (st === "processing" ? 0.25 : 0), 4, dt);
      const lidOpen = 1 - a.blink;
      for (let i = 0; i < 2; i++) {
        const e = eyes[i];
        const s = i === 0 ? -1 : 1;
        // upper lid: -1.25 rad = wide open, +0.3 = shut. It follows vertical gaze a little.
        const upOpen = -1.2 - a.browUp * 0.18 + a.browFurrow * 0.22 + a.gazeY * -0.3;
        e.upper.rotation.x = upOpen * lidOpen + 0.32 * (1 - lidOpen);
        e.lower.rotation.x = (1.25 - a.lowerLid * 0.55 + a.gazeY * 0.15) * lidOpen + -0.05 * (1 - lidOpen);
        const b = brows[i];
        b.position.y = browBase[i].y + a.browUp * 0.045 - a.browFurrow * 0.025 + Math.max(0, 1 - lidOpen) * -0.01;
        b.position.x = s * (0.29 - a.browFurrow * 0.02);
        // inner-end raise (worry) tilts each brow; curiosity raises one brow more
        b.rotation.z = s * (-a.browIn * 0.32 + a.browFurrow * 0.18) + (i === 1 ? curious * 0.12 : 0);
      }

      // ----- mouth -----
      const talk = speaking ? 1 : 0;
      a.jaw = smooth(a.jaw, vis.jaw * talk, 40, dt);
      a.round = smooth(a.round, vis.round * talk, 30, dt);
      a.wide = smooth(a.wide, vis.wide * talk, 30, dt);
      a.closed = smooth(a.closed, vis.closed * talk, 45, dt);
      a.fric = smooth(a.fric, vis.fric * talk, 35, dt);
      const open = a.jaw * (1 - a.closed);
      const smileK = a.smile * (1 - a.round);
      const shape: MouthShape = {
        halfW: 0.175 * (1 + a.wide * 0.16 - a.round * 0.34 + smileK * 0.1 - open * 0.05),
        upperTh: 0.021 * (1 - a.closed * 0.25),
        lowerTh: 0.026 * (1 - a.closed * 0.25) * (1 - a.fric * 0.2),
        upperY: (u) => 0.011 * (1 - u * u) - 0.006 * Math.exp(-(u * u) / 0.012) + smileK * 0.032 * u * u + open * 0.022 + a.fric * 0.004,
        lowerY: (u) => {
          const gap = 0.004 + open * 0.17 * Math.pow(1 - u * u, 0.75) + a.round * open * 0.02;
          return -0.031 - gap + smileK * 0.026 * u * u + a.fric * 0.018 + a.closed * 0.012;
        },
        z: (u) => 0.022 * (1 - u * u) - 0.034 * u * u + a.round * 0.045 * Math.sqrt(Math.max(0, 1 - u * u)) - a.fric * 0.01 * (1 - u * u),
      };
      writeLip(upperLip.geometry, shape, true);
      writeLip(lowerLip.geometry, shape, false);
      writeOpening(opening.geometry, shape);
      const topEdge = shape.upperY(0) - shape.upperTh * 0.55;
      const botEdge = shape.lowerY(0) + shape.lowerTh * 0.55;
      upperTeeth.position.set(0, topEdge - 0.012, shape.z(0) - 0.035);
      upperTeeth.scale.x = shape.halfW / 0.165;
      lowerTeeth.position.set(0, botEdge + 0.006 - a.fric * 0.0, shape.z(0) - 0.045 - a.fric * 0.0);
      lowerTeeth.scale.x = (shape.halfW / 0.165) * 0.9;
      tongue.position.set(0, botEdge - 0.028, shape.z(0) - 0.095);
      skull.morphTargetInfluences![0] = open;
      skull.morphTargetInfluences![1] = Math.max(0, a.smile - 0.15) * 1.2;

      // ----- camera framing: head and shoulders, like a video call -----
      const c = compactRef.current;
      const aspect = w / h;
      const fovV = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      // visible span: compact = face only; full = hair to mid-chest
      const spanH = c ? 2.75 : 4.5;
      const spanW = c ? 2.4 : 3.9;
      const zFit = Math.max(spanH / fovV, spanW / (fovV * Math.max(aspect, 0.01)));
      const centre = c ? -0.05 : -0.72;
      a.camZ = smooth(a.camZ, zFit, 5, dt);
      a.camY = smooth(a.camY, centre + (c ? 0.05 : 0.22), 5, dt);
      a.lookY = smooth(a.lookY, centre, 5, dt);
      camera.position.set(pointer.x * (c ? 0 : 0.12), a.camY + pointer.y * (c ? 0 : 0.05), a.camZ);
      camera.lookAt(0, a.lookY, 0);

      if (debug) {
        debug.jaw = Math.max(debug.jaw, open);
        debug.frames++;
        debug.silentFor = speaking ? 0 : debug.silentFor + dt;
        if (debug.silentFor > 0.15) debug.jawWhileSilent = Math.max(debug.jawWhileSilent, open);
        debug.openNow = open;
        if (a.blinkT >= 0 && a.blinkT < dt * 1.5) debug.blinks++;
      }
      renderer.render(scene, camera);
    };
    let debug: { jaw: number; jawWhileSilent: number; silentFor: number; openNow: number; frames: number; blinks: number } | null = null;
    try {
      if (localStorage.getItem("liveDebug") === "1") {
        debug = { jaw: 0, jawWhileSilent: 0, silentFor: 0, openNow: 0, frames: 0, blinks: 0 };
        (window as unknown as { __avatar: typeof debug }).__avatar = debug;
      }
    } catch {
      // storage blocked
    }
    host.dataset.webgl = "ready";
    frame();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onPointer);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [drive, gender]);

  return <div ref={hostRef} className={className} data-testid="avatar-3d" />;
}
