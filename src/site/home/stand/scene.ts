import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { rng, scatter } from "../../seats.ts";
import { rasterLine } from "./letters.ts";
import { standReport, standTargets } from "./store.ts";

/**
 * The hero: a stadium stand of 8,000 glossy seats seen from across the pitch. Every seat is a row of a
 * file. Counted rows raise a white card, held-back rows a blue one; letter seats hold theirs high and spell
 * the headline. On its own it runs a labelled simulation of an import; on scroll, the story drives it.
 */

export const COLS = 160;
export const ROWS = 50;
export const SEATS = COLS * ROWS;
const PX = 0.56;
const RD = 0.86;
const RR = 0.44;
const CURVE = 150;
const AISLES = [20, 140];
const AISLE_GAP = 0.9;
const CREST = ROWS * 7;
const BATCH = ROWS * 2;

const SEAT_HEX = [0xff3d8b, 0xff7a1a, 0xffc21a, 0x0fbf8f];

function colX(c: number): number {
  const gaps = AISLES.filter((a) => c >= a).length;
  return (c - (COLS - 1) / 2) * PX + (gaps - AISLES.length / 2) * AISLE_GAP;
}

function seatPose(c: number, r: number) {
  const x = colX(c);
  return { x, y: r * RR, z: -r * RD + (x * x) / (2 * CURVE), yaw: -x / CURVE };
}

/** Rounded-top outline of a moulded seat back. */
function backShape(w: number, h: number): THREE.Shape {
  const s = new THREE.Shape();
  const top = w * 0.42;
  s.moveTo(-w / 2, 0);
  s.lineTo(-w / 2, h - top);
  s.bezierCurveTo(-w / 2, h - top * 0.15, -w * 0.3, h, 0, h);
  s.bezierCurveTo(w * 0.3, h, w / 2, h - top * 0.15, w / 2, h - top);
  s.lineTo(w / 2, 0);
  s.lineTo(-w / 2, 0);
  return s;
}

function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, 0);
  s.lineTo(w / 2 - r, 0);
  s.quadraticCurveTo(w / 2, 0, w / 2, r);
  s.lineTo(w / 2, h - r);
  s.quadraticCurveTo(w / 2, h, w / 2 - r, h);
  s.lineTo(-w / 2 + r, h);
  s.quadraticCurveTo(-w / 2, h, -w / 2, h - r);
  s.lineTo(-w / 2, r);
  s.quadraticCurveTo(-w / 2, 0, -w / 2 + r, 0);
  return s;
}

/** One seat: a bevelled, slightly bent back and a pan, merged so 8,000 of them are a single draw call. */
function seatGeometry(): THREE.BufferGeometry {
  const extrude = { depth: 0.045, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.016, bevelSegments: 1, curveSegments: 3 };
  // Few segments (192 triangles a seat, 1.5 million for the stand); smooth normals across the bevels keep the plastic
  // looking moulded, not faceted.
  const smooth = (g: THREE.BufferGeometry) => {
    g.deleteAttribute("normal");
    g.deleteAttribute("uv");
    const out = mergeVertices(g, 1e-4);
    out.computeVertexNormals();
    g.dispose();
    return out;
  };
  const back = new THREE.ExtrudeGeometry(backShape(0.47, 0.52), extrude);
  // Bend the back so it curves around the sitter, like a moulded shell.
  const p = back.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - p.getX(i) * p.getX(i) * 0.55);
  back.rotateX(-0.16);
  back.translate(0, 0.4, -0.3);
  const pan = new THREE.ExtrudeGeometry(roundedRect(0.45, 0.36, 0.06), { ...extrude, depth: 0.04 });
  pan.rotateX(-Math.PI / 2 + 0.08);
  pan.translate(0, 0.38, 0.06);
  return mergeGeometries([smooth(back), smooth(pan)]);
}

/** A card: thin board with soft edges, 0 to 1 high so the shader can raise it by scaling. */
function cardGeometry(): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(roundedRect(0.56, 1, 0.03), { depth: 0.012, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 2 });
  g.translate(0, 0, -0.006);
  return g;
}

/** The concrete steps the rows stand on, following the stand's curve. */
function stepsGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const segs = 64;
  const x0 = colX(0) - 2;
  const x1 = colX(COLS - 1) + 2;
  const zAt = (x: number) => (x * x) / (2 * CURVE);
  const quad = (a: number[], b: number[], c: number[], d: number[]) => positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let r = 0; r <= ROWS; r++) {
    const y = r * RR;
    const front = -r * RD + RD * 0.5;
    for (let s = 0; s < segs; s++) {
      const xa = x0 + ((x1 - x0) * s) / segs;
      const xb = x0 + ((x1 - x0) * (s + 1)) / segs;
      // Tread
      quad([xa, y, front + zAt(xa)], [xb, y, front + zAt(xb)], [xb, y, front - RD + zAt(xb)], [xa, y, front - RD + zAt(xa)]);
      // Riser below the tread's front edge
      quad([xa, y - RR, front + zAt(xa)], [xb, y - RR, front + zAt(xb)], [xb, y, front + zAt(xb)], [xa, y, front + zAt(xa)]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

function boardTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 2048;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#0b0618";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.font = "bold 38px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  const words = ["ROW CALL", "SIMULATED IMPORT", "8,000 ROWS", "EVERY ROW ANSWERS", "SYNTHETIC DATA"];
  const colours = ["#ffffff", "#ffc21a", "#0fbf8f", "#ff3d8b", "#ff7a1a"];
  let x = 20;
  let i = 0;
  while (x < c.width) {
    ctx.fillStyle = colours[i % colours.length]!;
    ctx.fillText(words[i % words.length]!, x, 34);
    x += ctx.measureText(words[i % words.length]!).width + 60;
    i++;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  // The board is the inside of a curved wall, seen from its back face, so the texture is mirrored to read.
  t.repeat.set(-3, 1);
  return t;
}

function pitchTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 ? "#1d6b3f" : "#22784a";
    ctx.fillRect(0, i * 64, 512, 64);
  }
  const r = rng(99);
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? "255,255,255" : "0,0,0"},0.035)`;
    ctx.fillRect(r() * 512, r() * 512, 1, 2);
  }
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fillRect(0, 500, 512, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 3);
  t.anisotropy = 8;
  return t;
}

function letterMask(lines: string[], centreCol: number, topRow: number, lineGap: number): Uint8Array {
  const mask = new Uint8Array(SEATS);
  lines.forEach((line, li) => {
    const { cells, width } = rasterLine(line);
    const start = Math.round(centreCol - width / 2);
    for (const [cx, cy] of cells) {
      const c = start + cx;
      const r = topRow - li * (9 + lineGap) - cy;
      if (c >= 0 && c < COLS && r >= 0 && r < ROWS) mask[c * ROWS + r] = 1;
    }
  });
  return mask;
}

/** True if a letter seat is within two seats, so blue cards never sit in front of the headline. */
function nearLetters(mask: Uint8Array, c: number, r: number): boolean {
  for (let dc = -2; dc <= 2; dc++) {
    for (let dr = -2; dr <= 2; dr++) {
      const cc = c + dc;
      const rr = r + dr;
      if (cc >= 0 && cc < COLS && rr >= 0 && rr < ROWS && mask[cc * ROWS + rr]) return true;
    }
  }
  return false;
}

export interface StandHandle {
  dispose: () => void;
  setActive: (active: boolean) => void;
}

export function createStand(canvas: HTMLCanvasElement, options: { reducedMotion: boolean; onFirstFrame: () => void }): StandHandle {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  let dpr = Math.min(1.5, window.devicePixelRatio || 1);
  renderer.setPixelRatio(dpr);
  // Neutral keeps the seats' pink pink; ACES bleaches it to coral.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#120a26");
  scene.fog = new THREE.FogExp2("#140b2a", 0.0016);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.3;

  const camera = new THREE.PerspectiveCamera(28, 1, 1, 600);

  // Light: a warm key from the floodlights behind the camera, a cool rim from the roof, a little sky fill.
  const key = new THREE.DirectionalLight("#fff3e0", 2.1);
  key.position.set(-38, 70, 70);
  key.target.position.set(0, 8, -20);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -55;
  key.shadow.camera.right = 55;
  key.shadow.camera.top = 40;
  key.shadow.camera.bottom = -40;
  key.shadow.camera.near = 20;
  key.shadow.camera.far = 220;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.04;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight("#8fa8ff", 1.1);
  rim.position.set(30, 60, -90);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight("#6d5aa8", "#14301f", 0.3));

  // Seats
  const colours = scatter(COLS, ROWS, 2026);
  const alt = scatter(COLS, ROWS, 77);
  const seatGeo = seatGeometry();
  const stripe = new Float32Array(SEATS);
  const altCol = new Float32Array(SEATS * 3);
  const seatMat = new THREE.MeshPhysicalMaterial({ roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 1.1 });
  const uniforms = {
    uFront: { value: SEATS + CREST },
    uTime: { value: 0 },
    uLetters: { value: 1 },
    uPortrait: { value: 0 },
    uRollFrom: { value: -1 },
    uRollTo: { value: -1 },
    uRoll: { value: 0 },
    uFreeze: { value: 0 },
    uDone: { value: 0 },
    uRename: { value: 0 },
    uCrest: { value: CREST },
    uCounted: { value: 0 },
  };
  seatMat.onBeforeCompile = (shader) => {
    shader.uniforms.uRename = uniforms.uRename;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aStripe;\nattribute vec3 aAlt;\nuniform float uRename;")
      .replace("#include <color_vertex>", "#include <color_vertex>\nvColor.xyz = mix(vColor.xyz, aAlt, uRename * aStripe);");
  };
  const seats = new THREE.InstancedMesh(seatGeo, seatMat, SEATS);
  seats.castShadow = true;
  seats.receiveShadow = true;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const color = new THREE.Color();
  const jitter = rng(5);
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const i = c * ROWS + r;
      const pose = seatPose(c, r);
      q.setFromAxisAngle(up, pose.yaw + (jitter() - 0.5) * 0.04);
      m.compose(new THREE.Vector3(pose.x, pose.y, pose.z), q, one);
      seats.setMatrixAt(i, m);
      // Colours are scattered per row, no two neighbours alike.
      color.setHex(SEAT_HEX[colours[r * COLS + c]!]!);
      seats.setColorAt(i, color);
      const a = new THREE.Color(SEAT_HEX[alt[r * COLS + c]!]!);
      altCol.set([a.r, a.g, a.b], i * 3);
      stripe[i] = c >= 92 && c < 101 ? 1 : 0;
    }
  }
  seatGeo.setAttribute("aStripe", new THREE.InstancedBufferAttribute(stripe, 1));
  seatGeo.setAttribute("aAlt", new THREE.InstancedBufferAttribute(altCol, 3));
  scene.add(seats);

  // Cards
  const landscape = letterMask(["Every row answers."], (COLS - 1) / 2, 35, 0);
  const portrait = letterMask(["Every row", "answers."], (COLS - 1) / 2, 41, 2);
  const order = new Float32Array(SEATS);
  const maskL = new Float32Array(SEATS);
  const maskP = new Float32Array(SEATS);
  const held = new Float32Array(SEATS);
  const jit = new Float32Array(SEATS);
  const pick = rng(31);
  const heldOrders: number[] = [];
  const cardMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.5, metalness: 0, envMapIntensity: 0.6 });
  cardMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute float aOrder; attribute float aMask; attribute float aMaskP; attribute float aHeld; attribute float aJit;
uniform float uFront; uniform float uTime; uniform float uLetters; uniform float uPortrait; uniform float uCrest;
uniform float uRollFrom; uniform float uRollTo; uniform float uRoll; uniform float uFreeze; uniform float uDone; uniform float uCounted;
varying float vHeld; varying float vGlow; varying float vRoll;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
float mask = mix(aMask, aMaskP, uPortrait);
float o = aOrder + aJit * uCrest * 0.3;
float behind = uFront - o;
float counted = step(0.0, behind);
float crest = smoothstep(0.0, uCrest * 0.18, behind) * (1.0 - smoothstep(uCrest * 0.35, uCrest, behind));
float keep = max(mask * max(uLetters, counted), aHeld * counted);
float lift = max(max(counted * uCounted, crest), keep);
float inRoll = step(uRollFrom, aOrder) * step(aOrder, uRollTo);
lift = max(lift, inRoll * uRoll * 0.9);
lift = clamp(lift + 0.05 * sin(uTime * 2.6 + aJit * 6.2831) * (1.0 - uFreeze) * crest, 0.0, 1.0);
vHeld = aHeld * counted * (1.0 - mask);
vGlow = uDone * mask;
vRoll = inRoll * uRoll;
float h = 0.82 * lift;
transformed.y = transformed.y * h + 0.5 * lift;
if (lift < 0.01) transformed *= 0.0;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vHeld; varying float vGlow; varying float vRoll;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = mix(mix(vec3(1.0), vec3(0.0175, 0.0083, 0.57), vHeld), vec3(1.0, 0.05, 0.25), vRoll * 0.6);")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance = diffuseColor.rgb * (0.22 + vGlow * 0.35) * (1.0 - vHeld * 0.8);");
  };
  const cardGeo = cardGeometry();
  const cards = new THREE.InstancedMesh(cardGeo, cardMat, SEATS);
  cards.frustumCulled = false;
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const i = c * ROWS + r;
      const pose = seatPose(c, r);
      q.setFromAxisAngle(up, pose.yaw);
      m.compose(new THREE.Vector3(pose.x, pose.y + 0.3, pose.z - 0.12), q, one);
      cards.setMatrixAt(i, m);
      order[i] = i;
      maskL[i] = landscape[i]!;
      maskP[i] = portrait[i]!;
      jit[i] = pick();
      if (pick() < 0.008 && !nearLetters(landscape, c, r) && !nearLetters(portrait, c, r)) {
        held[i] = 1;
        heldOrders.push(i);
      }
    }
  }
  cardGeo.setAttribute("aOrder", new THREE.InstancedBufferAttribute(order, 1));
  cardGeo.setAttribute("aMask", new THREE.InstancedBufferAttribute(maskL, 1));
  cardGeo.setAttribute("aMaskP", new THREE.InstancedBufferAttribute(maskP, 1));
  cardGeo.setAttribute("aHeld", new THREE.InstancedBufferAttribute(held, 1));
  cardGeo.setAttribute("aJit", new THREE.InstancedBufferAttribute(jit, 1));
  scene.add(cards);

  // Concrete steps, the front wall with its LED board, the roof with floodlights, the pitch and the sky.
  const concrete = new THREE.MeshStandardMaterial({ color: "#3b3452", roughness: 0.92, metalness: 0 });
  const steps = new THREE.Mesh(stepsGeometry(), concrete);
  steps.receiveShadow = true;
  scene.add(steps);

  const board = boardTexture();
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(CURVE, CURVE, 1.6, 160, 1, true, Math.PI - 0.34, 0.68),
    new THREE.MeshStandardMaterial({ color: "#000000", emissive: "#ffffff", emissiveMap: board, emissiveIntensity: 2.2, roughness: 0.4, side: THREE.DoubleSide }),
  );
  // The stand follows a circle of radius CURVE centred towards the camera; the wall is its near arc.
  wall.position.set(0, -0.5, CURVE + RD * 0.5 + 1.2);
  scene.add(wall);

  const roofY = ROWS * RR + 6.5;
  const roofZ = -ROWS * RD - 2;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(110, 0.8, 26), new THREE.MeshStandardMaterial({ color: "#16102a", roughness: 0.7, metalness: 0.3 }));
  roof.position.set(0, roofY, roofZ + 9);
  scene.add(roof);
  const lampMat = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#fff6e6", emissiveIntensity: 3.2 });
  const lampGeo = new THREE.BoxGeometry(1.6, 0.25, 0.6);
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, 34);
  for (let i = 0; i < 34; i++) {
    const x = -52 + i * (104 / 33);
    m.compose(new THREE.Vector3(x, roofY - 0.75, roofZ + 21.4), new THREE.Quaternion(), one);
    lamps.setMatrixAt(i, m);
  }
  scene.add(lamps);
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(120, 10), new THREE.MeshStandardMaterial({ color: "#1a1330", roughness: 0.9 }));
  backWall.position.set(0, ROWS * RR + 2.5, -ROWS * RD - 1.2);
  scene.add(backWall);

  const pitch = new THREE.Mesh(
    new THREE.PlaneGeometry(260, 140),
    new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.85, envMapIntensity: 0.08, color: "#c8d6c8" }),
  );
  pitch.rotation.x = -Math.PI / 2;
  pitch.position.set(0, -1.3, 72);
  pitch.receiveShadow = true;
  scene.add(pitch);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(400, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {},
      vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader:
        "varying vec3 vP; void main(){ float h = vP.y; vec3 top = vec3(0.012,0.008,0.035); vec3 mid = vec3(0.05,0.025,0.11); vec3 low = vec3(0.2,0.07,0.16); vec3 c = mix(low, mid, smoothstep(0.0,0.12,h)); c = mix(c, top, smoothstep(0.12,0.45,h)); gl_FragColor = vec4(c,1.0); }",
    }),
  );
  scene.add(sky);

  // Post: bloom on the floodlights, the LED board and (softly) the cards, then tone mapping and sRGB.
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.28, 0.3, 1.7);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let portraitMode = false;
  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    const aspect = w / h;
    portraitMode = aspect < 0.95;
    uniforms.uPortrait.value = portraitMode ? 1 : 0;
    camera.aspect = aspect;
    // Frame a width of the stand: all of it on wide screens, the middle on tall ones (where the headline
    // breaks onto two lines). Seen from the upper tier across the pitch.
    const width = portraitMode ? 33 : Math.min(78, Math.max(66, 46 * aspect));
    const dist = portraitMode ? 112 : 118;
    camera.position.set(0, portraitMode ? 30 : 34, dist);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(width / 2 / (dist * aspect)));
    camera.lookAt(0, portraitMode ? 6 : 8.5, -20);
    camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
  }
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  // The simulation the hero runs by itself: a file of 8,000 rows is counted, the plug is pulled somewhere
  // past the middle, it picks up from the same seat, every row is accounted for, and a new file arrives.
  const sim = { t: 0, phase: "hold" as "hold" | "reset" | "count" | "plug" | "done", front: SEATS + CREST, plugAt: 0, phaseT: 0, plugged: false };
  const speed = SEATS / 9;
  function stepSim(dt: number) {
    sim.phaseT += dt;
    switch (sim.phase) {
      case "hold":
        if (sim.phaseT > 4.5) Object.assign(sim, { phase: "reset", phaseT: 0 });
        break;
      case "reset":
        sim.front = Math.max(0, sim.front - (SEATS + CREST) * dt * 0.9);
        if (sim.front <= 0) Object.assign(sim, { phase: "count", phaseT: 0, plugged: false, plugAt: Math.floor(SEATS * (0.45 + Math.random() * 0.25)) });
        break;
      case "count":
        sim.front += speed * dt;
        if (!sim.plugged && sim.front >= sim.plugAt) Object.assign(sim, { phase: "plug", phaseT: 0, plugged: true, front: sim.plugAt });
        if (sim.front >= SEATS + CREST) Object.assign(sim, { phase: "done", phaseT: 0, front: SEATS + CREST });
        break;
      case "plug":
        if (sim.phaseT > 2.2) Object.assign(sim, { phase: "count", phaseT: 0 });
        break;
      case "done":
        if (sim.phaseT > 1.2) Object.assign(sim, { phase: "hold", phaseT: 0 });
        break;
    }
  }

  // Values the render loop eases toward, so scrubbing back and forth never jumps.
  const eased = { story: 0, front: SEATS + CREST, rename: 0, plug: 0, rollback: 0, done: 0, letters: 1 };
  let active = true;
  let raf = 0;
  let first = true;
  let frames = 0;
  let frameMs = 0;
  let last = performance.now();

  function frame() {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const ms = now - last;
    last = now;
    const dt = Math.min(0.05, ms / 1000);
    const k = options.reducedMotion ? 1 : 1 - Math.exp(-dt * 7);
    const T = standTargets;
    if (!options.reducedMotion) stepSim(dt);
    else Object.assign(sim, { front: SEATS + CREST, phase: "hold" });

    const storyFront = T.front * (SEATS + CREST);
    eased.story += (T.story - eased.story) * k;
    eased.front += (storyFront - eased.front) * (options.reducedMotion ? 1 : 1 - Math.exp(-dt * 9));
    eased.rename += (T.rename - eased.rename) * k;
    eased.plug += (T.plug - eased.plug) * k;
    eased.rollback += (T.rollback - eased.rollback) * k;
    eased.done += (T.done - eased.done) * k;

    const s = eased.story;
    const simPlug = sim.phase === "plug" ? Math.min(1, sim.phaseT * 4) * (sim.phaseT < 1.8 ? 1 : Math.max(0, (2.2 - sim.phaseT) / 0.4)) : 0;
    const front = s < 0.5 ? sim.front : eased.front;
    const plug = THREE.MathUtils.lerp(simPlug, eased.plug, s);
    const roll = THREE.MathUtils.lerp(sim.phase === "plug" ? Math.max(0, Math.sin(Math.min(1, sim.phaseT / 1.1) * Math.PI)) : 0, eased.rollback, s);
    uniforms.uFront.value = front;
    uniforms.uLetters.value = 1 - s;
    // In the story a counted row shows the top of its card; in the hero only the wave and the headline do.
    // At the end the crowd lowers its cards and only the headline stays up.
    uniforms.uCounted.value = 0.26 * s * (1 - eased.done);
    uniforms.uFreeze.value = plug;
    uniforms.uRoll.value = roll;
    uniforms.uRollFrom.value = front;
    uniforms.uRollTo.value = front + BATCH;
    uniforms.uRename.value = eased.rename * s;
    uniforms.uDone.value = THREE.MathUtils.lerp(sim.phase === "done" ? Math.sin(Math.min(1, sim.phaseT / 1.2) * Math.PI) : 0, eased.done, s);
    if (plug < 0.5 && !options.reducedMotion) uniforms.uTime.value += dt;
    key.intensity = 2.1 - plug * 0.9;
    lampMat.emissiveIntensity = 3.2 - plug * 2;
    board.offset.x = (board.offset.x + dt * 0.02 * (1 - plug)) % 1;

    const countedSeats = Math.max(0, Math.min(SEATS, Math.floor(front)));
    standReport.total = SEATS;
    standReport.counted = countedSeats;
    standReport.held = heldOrders.filter((o) => o < countedSeats).length;
    standReport.phase =
      s >= 0.5
        ? T.plug > 0.5
          ? "plug"
          : T.front >= 0.999
            ? "done"
            : T.front > 0.56
              ? "resumed"
              : "counting"
        : sim.phase === "plug"
          ? "plug"
          : sim.phase === "hold" || sim.phase === "done"
            ? "done"
            : sim.plugged
              ? "resumed"
              : "counting";

    composer.render();
    if (first) {
      first = false;
      options.onFirstFrame();
    }
    // Step the resolution down if frames stay slow, then turn bloom off as a last resort.
    frames++;
    frameMs += ms;
    if (frames >= 60) {
      const avg = frameMs / frames;
      frames = 0;
      frameMs = 0;
      if (avg > 22 && dpr > 0.75) {
        dpr = Math.max(0.75, dpr - 0.25);
        resize();
      } else if (avg > 22 && bloom.enabled) {
        bloom.enabled = false;
      }
    }
  }
  renderer.shadowMap.needsUpdate = true;
  raf = requestAnimationFrame(frame);

  return {
    setActive(next: boolean) {
      if (next === active) return;
      active = next;
      if (active) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      } else cancelAnimationFrame(raf);
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      board.dispose();
      env.dispose();
      pmrem.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
