"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { AvatarDrive, AvatarGender } from "./Avatar3D";

/**
 * Realistic human presenter for the voice call: a scanned-quality rigged human (Microsoft Rocketbox avatar
 * library, MIT) animated live from the voice — jaw, lips and mouth corners from the audio visemes, blinking,
 * eye saccades and gaze, brow and cheek expressions, breathing and natural head motion. Framed like a webcam.
 */

type B = THREE.Bone | undefined;
const smooth = (cur: number, tgt: number, rate: number, dt: number) => cur + (tgt - cur) * (1 - Math.exp(-rate * dt));
const wave = (t: number, a: number, b: number, c: number) => Math.sin(t * a) * 0.5 + Math.sin(t * b + 1.3) * 0.3 + Math.sin(t * c + 2.1) * 0.2;

export default function RealAvatar({
  drive,
  compact = false,
  gender = "female",
  className = "",
  onFail,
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
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      host.dataset.webgl = "unavailable";
      onFail?.();
      return;
    }
    const mobile = window.matchMedia("(max-width: 640px)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.setAttribute("aria-hidden", "true");
    host.dataset.webgl = "loading";

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.55;
    // soft "ring light + window" portrait lighting
    scene.add(new THREE.HemisphereLight(0xffffff, 0x4a4a50, 0.9));
    const key = new THREE.DirectionalLight(0xfff3ea, 2.1);
    key.position.set(1.2, 2.2, 3.5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xf3f6ff, 0.9);
    fill.position.set(-2.5, 1, 2.5);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 1.2);
    rim.position.set(0, 2.5, -3);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(24, 1, 5, 2000);
    const base = `/live/avatars/${gender}/`;
    const tl = new THREE.TextureLoader();
    const tex = (f: string, srgb = true) => {
      const t = tl.load(base + f);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.flipY = true;
      return t;
    };
    const headMap = tex("head.jpg");
    const headN = tex("head_n.jpg", false);
    const bodyMap = tex("body.jpg");
    const bodyN = tex("body_n.jpg", false);
    const opac = tex("opacity.png");

    let disposed = false;
    let raf = 0;
    let model: THREE.Group | null = null;
    const bones: Record<string, B> = {};
    const rest = new Map<THREE.Bone, { q: THREE.Quaternion; p: THREE.Vector3 }>();

    // FBX textures are .tga files we don't ship: the loader is told to skip them and we assign our own maps.
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => (/\.(tga|tif|tiff|psd)$/i.test(url) ? "data:image/gif;base64,R0lGODlhAQABAAAAACw=" : url));
    const loader = new FBXLoader(manager);
    loader.load(
      base + "model.fbx",
      (fbx) => {
        if (disposed) return;
        model = fbx;
        const names: string[] = [];
        fbx.traverse((o) => {
          const bone = o as THREE.Bone;
          if (bone.isBone) {
            const n = bone.name.replace(/^Bip01_?/, "").replace(/[_\s]+/g, "");
            bones[n] = bone;
            rest.set(bone, { q: bone.quaternion.clone(), p: bone.position.clone() });
          }
          const m = o as THREE.SkinnedMesh;
          if (m.isMesh) {
            m.frustumCulled = false;
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            const next = mats.map((mat) => {
              const nm = (mat.name || "").toLowerCase();
              names.push(`${m.name}:${mat.name}`);
              const isOpacity = /opacity|hair|lash|alpha/.test(nm);
              const isHead = /head|face/.test(nm);
              const out = new THREE.MeshPhysicalMaterial({
                map: isOpacity ? opac : isHead ? headMap : bodyMap,
                normalMap: isOpacity ? null : isHead ? headN : bodyN,
                roughness: isHead ? 0.55 : 0.75,
                metalness: 0,
                sheen: isHead ? 0.25 : 0,
                sheenColor: new THREE.Color("#ffb59a"),
                transparent: isOpacity,
                alphaTest: isOpacity ? 0.12 : 0,
                side: isOpacity ? THREE.DoubleSide : THREE.FrontSide,
                depthWrite: !isOpacity,
              });
              if (isHead) out.normalScale.set(0.7, 0.7);
              out.name = mat.name;
              return out;
            });
            m.material = Array.isArray(m.material) ? next : next[0];
            m.renderOrder = 1;
          }
        });
        scene.add(fbx);
        // arms down from the T-pose
        const armDown = (n: string, r: readonly [number, number, number]) => {
          const b = bones[n];
          if (b) b.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2])));
        };
        armDown("LUpperArm", ARM_L);
        armDown("RUpperArm", ARM_R);
        for (const [b] of rest) rest.set(b, { q: b.quaternion.clone(), p: b.position.clone() });
        fbx.updateMatrixWorld(true);
        host.dataset.webgl = "ready";
        host.style.backgroundImage = "none";
        try {
          if (localStorage.getItem("liveDebug") === "1")
            (window as unknown as { __ra: unknown }).__ra = { names, bones: Object.keys(bones), THREE, bonesObj: bones, scene, camera, rest };
        } catch {
          // storage blocked
        }
      },
      undefined,
      () => {
        host.dataset.webgl = "failed";
        onFail?.();
      }
    );

    let w = 1;
    let h = 1;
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

    const a = { fric: 0, yaw: 0, pitch: 0, roll: 0, gx: 0, gy: 0, sx: 0, sy: 0, nextSac: 0, blink: 0, blinkT: -1, nextBlink: 1.2, jaw: 0, round: 0, wide: 0, closed: 0, smile: 0.2, brow: 0, nod: 0, lastE: 0, camZ: 0 };
    const clock = new THREE.Clock();
    const headPos = new THREE.Vector3();
    const eyeR = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const setRot = (b: B, x: number, y: number, z: number) => {
      if (!b) return;
      const r = rest.get(b);
      if (!r) return;
      q.setFromEuler(e.set(x, y, z));
      b.quaternion.copy(r.q).multiply(q);
    };
    const setPos = (b: B, x: number, y: number, z: number) => {
      if (!b) return;
      const r = rest.get(b);
      if (!r) return;
      b.position.set(r.p.x + x, r.p.y + y, r.p.z + z);
    };
    let visible = true;
    const io = new IntersectionObserver(([en]) => (visible = en.isIntersecting));
    io.observe(host);

    type Dbg = { jaw: number; jawWhileSilent: number; silentFor: number; frames: number; blinks: number };
    let debug: Dbg | null = null;
    try {
      if (localStorage.getItem("liveDebug") === "1") {
        // one counter for the whole session, even if the avatar is re-created (minimise / expand)
        const w = window as unknown as { __avatar?: Dbg };
        debug = w.__avatar || { jaw: 0, jawWhileSilent: 0, silentFor: 0, frames: 0, blinks: 0 };
        w.__avatar = debug;
      }
    } catch {
      // storage blocked
    }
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
      const speaking = st === "speaking";
      const vis = d?.visemes() || { jaw: 0, round: 0, wide: 0, closed: 0, fric: 0, energy: 0 };
      const emo = d?.emotion() || { happy: 0, concern: 0, curious: 0 };
      const userTalking = d?.userSpeaking() || false;

      if (model) {
        // ----- head and neck: idle drift, listening tilt, thinking look-away, nods on emphasis -----
        let yaw = wave(t, 0.27, 0.13, 0.41) * 0.05;
        let pitch = wave(t + 3, 0.21, 0.37, 0.11) * 0.025;
        let roll = wave(t + 7, 0.17, 0.23, 0.31) * 0.02;
        let gx = 0;
        let gy = 0;
        if (st === "listening" || st === "interrupted") {
          roll += 0.07; // a gentle, attentive head tilt
          if (userTalking) pitch += Math.max(0, Math.sin(t * 2.4)) * 0.025;
        } else if (st === "processing" || st === "connecting" || st === "reconnecting") {
          yaw += 0.06;
          pitch -= 0.03;
          gx = 0.25;
          gy = 0.18;
        } else if (speaking) {
          const onset = Math.max(0, vis.energy - a.lastE);
          a.nod = smooth(a.nod, onset * 1.4, 10, dt);
          pitch += a.nod * 0.08;
          yaw += Math.sin(t * 0.8) * 0.03;
        }
        a.lastE = vis.energy;
        a.yaw = smooth(a.yaw, yaw, 1.8, dt);
        a.pitch = smooth(a.pitch, pitch, speaking ? 4 : 2, dt);
        a.roll = smooth(a.roll, roll, 1.6, dt);
        // biped head bones: x = turn, y = tilt, z = nod (down)
        setRot(bones.Neck, a.yaw * 0.4, a.roll * 0.4, -a.pitch * 0.4);
        setRot(bones.Head, a.yaw * 0.6, a.roll * 0.6, -a.pitch * 0.6);
        // breathing
        const br = Math.sin(t * 1.3);
        setRot(bones.Spine2, 0, 0, br * 0.008);

        // ----- eyes -----
        if (t > a.nextSac) {
          // mostly eye contact, with small natural glances
          const away = Math.random() < 0.25;
          a.sx = (Math.random() - 0.5) * (away ? 0.12 : 0.04);
          a.sy = (Math.random() - 0.5) * (away ? 0.06 : 0.025);
          a.nextSac = t + 1.2 + Math.random() * 2.8;
        }
        const micro = Math.sin(t * 7.3) * 0.004 + Math.sin(t * 11.1) * 0.003; // tiny fixational drift
        a.gx = smooth(a.gx, gx + a.sx + micro, 16, dt);
        a.gy = smooth(a.gy, gy + a.sy + micro * 0.6, 16, dt);
        for (const n of ["LEye", "REye"]) setRot(bones[n], 0, a.gx * 0.6, a.gy * 0.5);

        // blink
        if (a.blinkT < 0 && t > a.nextBlink) a.blinkT = 0;
        if (a.blinkT >= 0) {
          a.blinkT += dt;
          const p = a.blinkT / 0.17;
          a.blink = p < 0.45 ? p / 0.45 : Math.max(0, 1 - (p - 0.45) / 0.55);
          if (a.blinkT > 0.17) {
            a.blink = 0;
            a.blinkT = -1;
            a.nextBlink = t + 2 + Math.random() * 4 + (Math.random() < 0.15 ? -1.8 : 0);
          }
        }
        for (const s of ["L", "R"]) {
          setRot(bones[`${s}EyeBlinkTop`], 0, 0, a.blink * 1.7 - a.brow * 0.15);
          setPos(bones[`${s}EyeBlinkTop`], -a.blink * 0.6, 0, 0);
          setRot(bones[`${s}EyeBlinkBottom`], 0, 0, -a.blink * 0.25);
        }

        // ----- mouth from the voice -----
        const talk = speaking ? 1 : 0;
        const jt = Math.min(1, vis.jaw * 1.15) * talk;
        a.jaw = smooth(a.jaw, jt < 0.04 ? 0 : jt, jt > a.jaw ? 26 : talk ? 18 : 34, dt); // opens a bit faster than it closes; shuts promptly when the voice stops
        a.round = smooth(a.round, vis.round * talk, 16, dt);
        a.wide = smooth(a.wide, vis.wide * talk, 16, dt);
        a.closed = smooth(a.closed, vis.closed * talk, talk ? 24 : 34, dt);
        a.fric = smooth(a.fric, vis.fric * talk, 18, dt);
        const open = a.jaw * (1 - a.closed);
        // warm by default; smiles widen with happy content, soften with concern
        a.smile = smooth(a.smile, 0.42 + emo.happy * 0.75 - emo.concern * 0.35 + (st === "listening" ? 0.12 : 0) + (speaking ? 0.05 : 0), 3, dt);
        // face bones: local x points up (lips, corners, cheeks, brows move along x); the jaw opens about z
        setRot(bones.MJaw, 0, 0, open * 0.36 + a.round * 0.03);
        setPos(bones.MUpperLip, open * 0.24 + a.fric * 0.08, 0, 0);
        setPos(bones.MBottomLip, -open * 0.34 + a.closed * 0.16, 0, 0);
        for (const [s, side] of [["L", 1], ["R", -1]] as const) {
          setPos(bones[`${s}MouthCorner`], a.smile * 0.55 + a.wide * 0.08, 0, side * (a.round * 0.25 - a.wide * 0.15 - a.smile * 0.06));
          setPos(bones[`${s}Cheek`], a.smile * 0.38, 0, 0);
          setPos(bones[`${s}Upperlip`], open * 0.08, 0, 0);
          setPos(bones[`${s}InnerEyebrow`], (a.brow + emo.concern * 0.5) * 0.5, 0, 0);
          setPos(bones[`${s}OuterEyebrow`], a.brow * 0.35, 0, 0);
        }
        setPos(bones.MMiddleEyebrow, (a.brow * 0.3 - emo.concern * 0.2) * 0.5, 0, 0);
        a.brow = smooth(a.brow, emo.curious * 0.7 + emo.happy * 0.45 + (st === "interrupted" ? 0.8 : 0) + (st === "listening" && userTalking ? 0.25 : 0), 5, dt);

        // ----- camera: webcam framing on the face (model units are centimetres, face looks down +z) -----
        const le = bones.LEye;
        const re = bones.REye;
        if (le && re) {
          le.getWorldPosition(headPos);
          re.getWorldPosition(eyeR);
          headPos.add(eyeR).multiplyScalar(0.5);
          const c = compactRef.current;
          const aspect = w / h;
          const fov = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
          // portrait framing: face, neck and the top of the shoulders
          const spanH = c ? 30 : 40 * FRAME.scale;
          const spanW = c ? 26 : 37 * FRAME.scale;
          const z = Math.max(spanH / fov, spanW / (fov * Math.max(aspect, 0.01)));
          a.camZ = a.camZ ? smooth(a.camZ, z, 5, dt) : z;
          const cy = headPos.y - (c ? 3 : 5.5 * FRAME.scale);
          camera.position.set(0, cy + 3, headPos.z + a.camZ);
          camera.lookAt(0, cy, headPos.z);
        }
      }
      if (debug && model) {
        const open = a.jaw * (1 - a.closed);
        debug.jaw = Math.max(debug.jaw, open);
        debug.frames++;
        debug.silentFor = speaking ? 0 : debug.silentFor + dt;
        if (debug.silentFor > 0.15) debug.jawWhileSilent = Math.max(debug.jawWhileSilent, open);
        if (a.blinkT >= 0 && a.blinkT < dt * 1.5) debug.blinks++;
      }
      renderer.render(scene, camera);
    };
    frame();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      [headMap, headN, bodyMap, bodyN, opac].forEach((t) => t.dispose());
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [drive, gender, onFail]);

  // a still of the presenter shows instantly while the 3D model loads (then the live render takes over)
  return (
    <div
      ref={hostRef}
      className={className}
      data-testid="avatar-3d"
      data-kind="real"
      style={{ backgroundImage: `url(/live/avatars/${gender}/poster${compact ? "-face" : ""}.jpg)`, backgroundSize: "cover", backgroundPosition: "center 30%" }}
    />
  );
}

/* Rig calibration (Rocketbox / 3ds Max biped): arms from the T-pose down beside the body. */
const ARM_L = [1.3, 0.2, -0.7] as const;
const ARM_R = [-0.6, -0.6, -0.4] as const;
const FRAME = { scale: 1 };
