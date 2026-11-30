"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Visemes } from "@/lib/live/lipsync";
import type { LiveState } from "@/lib/live/session";

/**
 * Nova — a real-time 3D humanoid robot built procedurally in Three.js (no external model download, so it loads
 * instantly and works offline).
 *
 * Face rig: eyeballs with shader irises (pupils dilate while listening), cornea highlights, upper/lower eyelids
 * (blinks, squints), brows (raise / furrow / inner-raise), jaw-open and smile blendshapes on the head mesh, and fully parametric lips rebuilt every
 * frame from viseme weights (jaw, rounding, spread, closure, f/s) — teeth and tongue show through the opening via a
 * stencil mask. Body: breathing, head motion per state, chest core and ear lights in the state colour.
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

const STATE_COLOR: Record<LiveState, string> = {
  idle: "#60a5fa",
  connecting: "#818cf8",
  listening: "#22d3ee",
  processing: "#a78bfa",
  speaking: "#7dd3fc",
  interrupted: "#f0abfc",
  reconnecting: "#a78bfa",
  error: "#f59e0b",
  ended: "#64748b",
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
      uA: { value: new THREE.Color("#38bdf8") },
      uB: { value: new THREE.Color("#1e3a8a") },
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

function glowMaterial(color: string) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(color) }, uI: { value: 0.5 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uI; varying vec2 vUv;
      void main(){ float d = length(vUv - 0.5) * 2.0; float g = pow(max(0.0, 1.0 - d), 2.4) * uI; gl_FragColor = vec4(uColor * g, g); }`,
  });
}

const smooth = (cur: number, tgt: number, rate: number, dt: number) => cur + (tgt - cur) * (1 - Math.exp(-rate * dt));
const wave = (t: number, a: number, b: number, c: number) => Math.sin(t * a) * 0.5 + Math.sin(t * b + 1.3) * 0.3 + Math.sin(t * c + 2.1) * 0.2;

export default function Avatar3D({ drive, compact = false, className = "" }: { drive: React.RefObject<AvatarDrive>; compact?: boolean; className?: string }) {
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

    // ---------- lights ----------
    scene.add(new THREE.HemisphereLight(0x9db4ff, 0x0b1020, 0.5));
    const key = new THREE.DirectionalLight(0xe6eeff, 2.4);
    key.position.set(2.4, 3, 4.5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x7aa2ff, 0.55);
    fill.position.set(-3.5, 0.5, 2.5);
    scene.add(fill);
    const rimA = new THREE.DirectionalLight(0x22d3ee, 2.6);
    rimA.position.set(-3, 2.2, -3);
    scene.add(rimA);
    const rimB = new THREE.DirectionalLight(0x8b5cf6, 2.6);
    rimB.position.set(3, 2.2, -3);
    scene.add(rimB);

    // ---------- materials ----------
    const skin = new THREE.MeshPhysicalMaterial({ color: "#e4e9f2", roughness: 0.34, metalness: 0.08, clearcoat: 0.85, clearcoatRoughness: 0.22, sheen: 0.35, sheenColor: new THREE.Color("#a5d8ff") });
    const graphite = new THREE.MeshPhysicalMaterial({ color: "#1a2030", roughness: 0.38, metalness: 0.7, clearcoat: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: "#070a12", roughness: 0.6 });
    const stateMat = new THREE.MeshStandardMaterial({ color: "#0b1220", emissive: new THREE.Color("#22d3ee"), emissiveIntensity: 2.2, roughness: 0.3 });
    const browMat = new THREE.MeshPhysicalMaterial({ color: "#2a3142", roughness: 0.45, metalness: 0.3, clearcoat: 0.6, side: THREE.DoubleSide });
    const lipMat = new THREE.MeshPhysicalMaterial({ color: "#b9808b", roughness: 0.42, metalness: 0.02, clearcoat: 0.55, clearcoatRoughness: 0.25, side: THREE.DoubleSide });
    const scleraMat = new THREE.MeshPhysicalMaterial({ color: "#f3f5fa", roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.05 });
    const corneaMat = new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.02, metalness: 0, transparent: true, opacity: 0.18, clearcoat: 1, depthWrite: false });
    const lidMat = skin.clone();
    lidMat.side = THREE.DoubleSide;
    const lashMat = new THREE.MeshStandardMaterial({ color: "#151a26", roughness: 0.7 });

    // ---------- body ----------
    const root = new THREE.Group();
    scene.add(root);
    const torso = new THREE.Group();
    torso.position.y = -2.25;
    root.add(torso);
    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), graphite);
    shoulders.scale.set(1.6, 0.72, 0.78);
    torso.add(shoulders);
    const chest = new THREE.Mesh(new THREE.SphereGeometry(1.01, 64, 32, Math.PI / 2 - 0.9, 1.8, 0.35, 1.0), skin);
    chest.scale.set(1.6, 0.72, 0.78);
    torso.add(chest);
    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.022, 16, 64), stateMat);
    coreRing.position.set(0, 0.22, 0.74);
    coreRing.rotation.x = -0.25;
    torso.add(coreRing);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.085, 32, 16), stateMat);
    core.position.set(0, 0.22, 0.72);
    torso.add(core);
    const coreLight = new THREE.PointLight(0x22d3ee, 1.2, 3, 2);
    coreLight.position.set(0, 0.3, 1.2);
    torso.add(coreLight);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.012, 8, 96), stateMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.62;
    torso.add(collar);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.9, 40), graphite);
    neck.position.y = -1.32;
    root.add(neck);
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.315 + i * 0.022, 0.012, 8, 64), i === 1 ? stateMat : graphite);
      r.rotation.x = Math.PI / 2;
      r.position.y = -1.08 - i * 0.2;
      root.add(r);
    }

    // ---------- head ----------
    const head = new THREE.Group();
    root.add(head);
    // A sculpted head: wider cranium, tapering cheeks and a narrower chin, slightly flattened face.
    const SK = new THREE.Vector3(0.84, 1.04, 0.94);
    const headGeo = new THREE.SphereGeometry(1, 128, 96);
    {
      const p = headGeo.attributes.position;
      const ss = (e0: number, e1: number, x: number) => {
        const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
        return t * t * (3 - 2 * t);
      };
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i);
        const y = p.getY(i);
        let z = p.getZ(i);
        const low = ss(0.05, -1, y); // 0 above the cheekbones → 1 at the chin
        x *= 1 - 0.2 * Math.pow(low, 1.3) + 0.03 * ss(0.1, 0.7, y);
        if (z > 0) z *= 1 - 0.07 * ss(0.2, 0.9, z) * (1 - low * 0.5);
        if (z > 0) z *= 1 + 0.05 * low * ss(0.3, 0.9, z); // chin comes forward a little
        p.setXYZ(i, x, y, z);
      }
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

    const accentMat = stateMat.clone();
    // side panels with light seams
    for (const s of [-1, 1]) {
      const seam = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.008, 8, 128), accentMat);
      seam.rotation.y = Math.PI / 2;
      seam.position.set(s * 0.8, 0.02, -0.05);
      head.add(seam);
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.3, 0.14, 48), graphite);
      pod.rotation.z = Math.PI / 2;
      pod.position.set(s * 0.84, 0.02, -0.05);
      head.add(pod);
      const podRing = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.02, 12, 64), stateMat);
      podRing.rotation.y = Math.PI / 2;
      podRing.position.set(s * 0.915, 0.02, -0.05);
      head.add(podRing);
    }
    // crown light strip (over the top, behind the hairline)
    const crown = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.007, 6, 160, Math.PI * 0.5), accentMat);
    crown.rotation.set(0, Math.PI / 2, Math.PI / 2 - Math.PI * 0.12);
    crown.scale.set(SK.x * 1.004, SK.y * 1.004, SK.z * 1.004);
    head.add(crown);

    // nose
    const noseS = surf(0, -0.12);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.07, 32, 16), skin);
    nose.scale.set(0.55, 1.25, 0.62);
    nose.position.set(0, -0.12, noseS.z - 0.012);
    head.add(nose);

    // eyes
    type Eye = { group: THREE.Group; ball: THREE.Group; upper: THREE.Group; lower: THREE.Group; iris: THREE.ShaderMaterial };
    const eyes: Eye[] = [];
    for (const s of [-1, 1]) {
      const es = surf(s * 0.29, 0.12);
      const group = new THREE.Group();
      group.position.set(s * 0.29, 0.12, es.z - 0.062);
      head.add(group);
      const socket = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), dark);
      socket.scale.set(0.158, 0.13, 0.03);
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
      const catch1 = new THREE.Mesh(new THREE.CircleGeometry(0.011, 16), new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.9 }));
      catch1.position.set(-0.022, 0.026, 0.121);
      group.add(catch1);
      // eyelids: hemisphere shells rotating about the eye centre
      const mkLid = (top: boolean) => {
        const g = new THREE.Group();
        const geo = new THREE.SphereGeometry(0.124, 48, 16, 0, Math.PI * 2, top ? 0 : Math.PI / 2, Math.PI / 2);
        g.add(new THREE.Mesh(geo, lidMat));
        const lash = new THREE.Mesh(new THREE.TorusGeometry(0.1245, top ? 0.007 : 0.0035, 6, 48, Math.PI), lashMat);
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
      const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.018, 10, false), browMat);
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

    // ---------- environment: aura, rings, particles ----------
    const aura = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), glowMaterial("#22d3ee"));
    aura.position.set(0, -0.2, -2.2);
    scene.add(aura);
    const auraMat = aura.material as THREE.ShaderMaterial;
    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.006, 6, 200), new THREE.MeshBasicMaterial({ color: "#7dd3fc", transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending }));
    halo.rotation.x = Math.PI / 2 - 0.12;
    halo.position.y = -1.78;
    scene.add(halo);
    const halo2 = halo.clone();
    halo2.material = (halo.material as THREE.MeshBasicMaterial).clone();
    halo2.scale.setScalar(1.25);
    halo2.position.y = -1.86;
    scene.add(halo2);
    const pCount = mobile ? 180 : 360;
    const pPos = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      const r = 2.8 + Math.random() * 3.5;
      const th = Math.random() * Math.PI * 2;
      const y = (Math.random() - 0.5) * 6;
      pPos.set([Math.cos(th) * r, y, Math.sin(th) * r - 1.5], i * 3);
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
    const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: "#93c5fd", size: 0.028, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(particles);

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
      pupil: 0.34, glow: 0.4, aura: 0.45, nod: 0, lastEnergy: 0, interruptT: 0, camZ: 7, camY: -0.5, lookY: -0.55,
      color: new THREE.Color(STATE_COLOR.idle),
    };
    let prevState: LiveState = "idle";
    const tmpColor = new THREE.Color();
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
      const mic = d?.micLevel() || 0;
      const userTalking = d?.userSpeaking() || false;

      // colour of lights by state
      tmpColor.set(STATE_COLOR[st]);
      a.color.lerp(tmpColor, 1 - Math.exp(-dt * 4));
      stateMat.emissive.copy(a.color);
      coreLight.color.copy(a.color);
      auraMat.uniforms.uColor.value.copy(a.color);
      (halo.material as THREE.MeshBasicMaterial).color.copy(a.color);
      (halo2.material as THREE.MeshBasicMaterial).color.copy(a.color);
      accentMat.emissive.copy(a.color);
      const pulse =
        st === "speaking" ? 1.6 + vis.energy * 2.6 : st === "listening" ? 1.6 + mic * 4 : st === "processing" || st === "reconnecting" || st === "connecting" ? 1.6 + Math.sin(t * 5) * 0.9 : st === "error" ? 1.2 + Math.sin(t * 2) * 0.4 : 1.4 + Math.sin(t * 1.4) * 0.3;
      stateMat.emissiveIntensity = pulse;
      accentMat.emissiveIntensity = pulse * 0.45;
      coreLight.intensity = 0.6 + pulse * 0.35;
      a.aura = smooth(a.aura, st === "speaking" ? 0.55 + vis.energy * 0.5 : st === "listening" ? 0.5 + mic * 0.8 : st === "ended" ? 0.15 : 0.42, 6, dt);
      auraMat.uniforms.uI.value = a.aura;
      core.scale.setScalar(1 + (speaking ? vis.energy * 0.25 : mic * 0.3));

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
      a.glow = smooth(a.glow, speaking ? 0.45 + vis.energy * 0.6 : st === "listening" ? 0.55 : 0.35, 6, dt);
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
        const upOpen = -1.05 - a.browUp * 0.18 + a.browFurrow * 0.22 + a.gazeY * -0.3;
        e.upper.rotation.x = upOpen * lidOpen + 0.32 * (1 - lidOpen);
        e.lower.rotation.x = (1.15 - a.lowerLid * 0.55 + a.gazeY * 0.15) * lidOpen + -0.05 * (1 - lidOpen);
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
        upperTh: 0.0165 * (1 - a.closed * 0.25),
        lowerTh: 0.0205 * (1 - a.closed * 0.25) * (1 - a.fric * 0.2),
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

      // ----- environment -----
      particles.rotation.y = t * 0.02;
      halo.rotation.z = t * 0.15;
      halo2.rotation.z = -t * 0.1;
      (halo.material as THREE.MeshBasicMaterial).opacity = 0.25 + a.aura * 0.4;
      (halo2.material as THREE.MeshBasicMaterial).opacity = 0.12 + a.aura * 0.25;

      // ----- camera framing -----
      const c = compactRef.current;
      const aspect = w / h;
      const portrait = aspect < 0.8;
      const needW = c ? 2.2 : portrait ? 3.3 : 2.7;
      const fovH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const zFull = Math.max(8.2, needW / (fovH * aspect));
      a.camZ = smooth(a.camZ, c ? Math.max(4.6, needW / (fovH * Math.max(aspect, 0.01))) : zFull, 5, dt);
      a.camY = smooth(a.camY, c ? 0.0 : portrait ? -0.9 : -0.3, 5, dt);
      a.lookY = smooth(a.lookY, c ? -0.02 : portrait ? -1.1 : -0.42, 5, dt);
      camera.position.set(pointer.x * (c ? 0 : 0.18), a.camY + pointer.y * (c ? 0 : 0.08), a.camZ);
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
  }, [drive]);

  return <div ref={hostRef} className={className} data-testid="avatar-3d" />;
}
