import * as THREE from 'three';
import { SoundSystem } from './audio.js';

const VERSION = 'v0.11';
const sound = new SoundSystem();
// Werte für den Ton, werden jedes Bild neu gesetzt
const snd = { tl: 0, tr: 0, flow: 0, relief: false, swing: 0, cut: 0, spill: 0, toTruck: false, truckSpeed: 0 };

// ---------- Konfiguration ----------
const N = 160;                 // Rasterzellen pro Seite
const CELL = 0.5;              // Meter pro Zelle
const WORLD = N * CELL;        // 80 m Kantenlänge
const CELL_AREA = CELL * CELL;
const BASE = -3.0;             // Sohle: Oberfläche = BASE + Schichten + lockeres Material
const MAX_LOAD = 1.2;          // m³ im Löffel
const LAYERS = ['asphalt', 'kies', 'mutterboden', 'untergrund']; // gewachsener Boden, von oben nach unten
const LABEL = { asphalt: 'Asphalt', kies: 'Kies', mutterboden: 'Mutterboden', untergrund: 'Untergrund' };
const TINT = {
  asphalt: new THREE.Color(0x44474d),
  kies: new THREE.Color(0xcfc8b4),
  mutterboden: new THREE.Color(0x6b4e33),
  untergrund: new THREE.Color(0xa58d68),
};
const deg = THREE.MathUtils.degToRad;
const LOOSE_LIM = CELL * Math.tan(deg(34));   // Schüttwinkel lockeres Material
const NAT_LIM = CELL * Math.tan(deg(70));     // gewachsener Boden hält steile Wände, bricht erst darüber nach
const RELAX_EPS = 0.01;                       // 1 cm Toleranz, damit das Nachrutschen zur Ruhe kommt

// Steuerung: false = ISO (Europa, Standard), true = SAE (USA)
const SAE_PATTERN = false;

// Kettenbagger ca. 22 t
const BOOM_LEN = 5.2;
const STICK_LEN = 2.7;
const BUCKET_W = 0.95;
const LIMIT = {
  boom: [-0.75, 0.85],     // Ausleger (positiv = hoch)
  stick: [0.15, 2.35],     // Stiel relativ zum Ausleger: gestreckt bis eingezogen, kein Überknicken
  bucket: [-1.3, 2.3],     // Löffel: ausgekippt bis voll eingerollt
};
const RATE = { boom: 0.5, stick: 0.75, bucket: 1.0, swing: 0.5 };
const TRACK_SPEED = 1.8;   // m/s pro Kette
const TURN_GAIN = 0.22;
const SPILL_UP = 0.15;     // so weit muss die Löffelöffnung nach oben zeigen, damit das Material liegen bleibt

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const zeroLoad = () => ({ asphalt: 0, kies: 0, mutterboden: 0, untergrund: 0 });

// ---------- Renderer / Szene ----------
const canvas = document.getElementById('c');
// Verliert das Handy den Grafikkontext (Speicher knapp), stellt der Browser ihn wieder her statt einzufrieren
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); console.warn('WebGL-Kontext verloren'); }, false);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;        // Schatten einmal pro Bild, auch wenn in VR zweimal gezeichnet wird

const scene = new THREE.Scene();
scene.background = makeSkyTexture();
scene.fog = new THREE.Fog(0xcfe3f2, 70, 260);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.05, 400);

scene.add(new THREE.HemisphereLight(0xdfefff, 0x6b5a45, 0.9));
const sun = new THREE.DirectionalLight(0xfff1d6, 1.6);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 160 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.camera.layers.enable(1);           // Außenteile der Kabine werfen ebenfalls Schatten
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

// ---------- Prozedurale Texturen ----------
function makeSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#4f86c0');
  gr.addColorStop(0.65, '#cfe3f2');
  gr.addColorStop(1, '#cfe3f2');
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noiseP(x, y, P) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % P) + P) % P, x1 = (x0 + 1) % P;
  const y0 = ((yi % P) + P) % P, y1 = (y0 + 1) % P;
  const a = hash2(x0, y0), b = hash2(x1, y0), c = hash2(x0, y1), d = hash2(x1, y1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbmP(x, y, P, octaves) {
  let s = 0, amp = 0.5, f = 1;
  for (let o = 0; o < octaves; o++) {
    s += amp * noiseP(x * f, y * f, P * f);
    f *= 2; amp *= 0.5;
  }
  return s;
}

// Erde: Klumpen, Körnung, Steine (Graustufen, Farbe kommt aus den Vertexfarben)
function makeEarthTexture(size) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  const bump = document.createElement('canvas');
  bump.width = size; bump.height = size;
  const bg = bump.getContext('2d');
  const bimg = bg.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size * 4, v = y / size * 4;
      const big = fbmP(u, v, 4, 4);
      const fine = noiseP(x / size * 64, y / size * 64, 64);
      let val = 0.5 + 0.45 * (big - 0.5) + 0.25 * (fine - 0.5);
      const h = hash2(x * 0.37 + 11, y * 0.71 + 3);
      if (h > 0.985) val += 0.22;
      else if (h < 0.02) val -= 0.18;
      const gray = clamp(val, 0, 1) * 255;
      const o = (y * size + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = gray;
      img.data[o + 3] = 255;
      bimg.data[o] = bimg.data[o + 1] = bimg.data[o + 2] = clamp(0.5 + 0.5 * (fine - 0.5) + (h > 0.985 ? 0.5 : 0), 0, 1) * 255;
      bimg.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  bg.putImageData(bimg, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  const tb = new THREE.CanvasTexture(bump);
  tb.wrapS = tb.wrapT = THREE.RepeatWrapping;
  return { map: t, bump: tb };
}

function makeCorrugatedTexture(light, darkC) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  for (let x = 0; x < 64; x++) {
    g.fillStyle = (x % 16) < 8 ? light : darkC;
    g.fillRect(x, 0, 1, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 2);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Kettenglieder mit Greifstegen
function makeTrackTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#26282c';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#4e535a';
  g.fillRect(0, 0, 10, 64);
  g.fillStyle = '#35393f';
  g.fillRect(10, 0, 3, 64);
  g.fillStyle = '#1c1e21';
  g.fillRect(30, 28, 4, 8);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Kühlergrill / Lüftungsgitter
function makeGrilleTexture(bars, bg, bar) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = bar;
  const step = 64 / bars;
  for (let i = 0; i < bars; i++) g.fillRect(0, i * step + step * 0.3, 64, step * 0.4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- Gelände: Schichtraster mit lockerem Material ----------
const thick = {};
for (const L of LAYERS) thick[L] = new Float32Array(N * N);
const looseT = new Float32Array(N * N);       // Stärke lockeres (geschüttetes) Material obenauf
const looseType = new Uint8Array(N * N);      // Materialart des lockeren Materials (Index in LAYERS)
const surf = new Float32Array(N * N);
const shade = new Float32Array(N * N);
let terrainDirty = true;
const dirty = { x0: 0, x1: N - 1, z0: 0, z1: N - 1 };   // geänderter Bereich, nur der wird neu aufgebaut
const active = new Set();                     // Zellen, die auf Böschungsbruch geprüft werden

function cellAt(x, z) {
  const cx = Math.round(x / CELL), cz = Math.round(z / CELL);
  if (cx < 0 || cz < 0 || cx >= N || cz >= N) return -1;
  return cz * N + cx;
}
function refreshCell(k) {
  let s = BASE + looseT[k];
  for (const L of LAYERS) s += thick[L][k];
  surf[k] = s;
}
function markActive(k) {
  active.add(k);
  const x = k % N, z = (k / N) | 0;
  if (x < dirty.x0) dirty.x0 = x;
  if (x > dirty.x1) dirty.x1 = x;
  if (z < dirty.z0) dirty.z0 = z;
  if (z > dirty.z1) dirty.z1 = z;
  if (x > 0) active.add(k - 1);
  if (x < N - 1) active.add(k + 1);
  if (z > 0) active.add(k - N);
  if (z < N - 1) active.add(k + N);
  terrainDirty = true;
}
// Trägt von oben ab: erst lockeres Material, dann gewachsene Schichten. Mengen in m³.
function removeTop(k, depth, out, nat) {
  let d = depth;
  if (looseT[k] > 0 && d > 0) {
    const t = Math.min(looseT[k], d);
    looseT[k] -= t;
    out[LAYERS[looseType[k]]] += t * CELL_AREA;
    d -= t;
  }
  for (const L of LAYERS) {
    if (d <= 0) break;
    const t = Math.min(thick[L][k], d);
    if (t <= 0) continue;
    thick[L][k] -= t;
    out[L] += t * CELL_AREA;
    if (nat) nat[L] += t * CELL_AREA;
    d -= t;
  }
  refreshCell(k);
  markActive(k);
  return depth - d;
}
function depositLoose(k, typeIdx, depth) {
  if (k < 0 || depth <= 0) return;
  if (depth > looseT[k]) looseType[k] = typeIdx;
  looseT[k] += depth;
  refreshCell(k);
  markActive(k);
}
function dominantOf(obj) {
  let best = 'untergrund', v = -1;
  for (const L of LAYERS) if (obj[L] > v) { v = obj[L]; best = L; }
  return best;
}

// Böschungsbruch: zu steile Flanken rutschen nach, lockeres Material bildet einen Schüttkegel
const NB = [1, -1, N, -N];
function relax(maxChecks) {
  if (!active.size) return;
  const list = Array.from(active);
  active.clear();
  let checks = 0;
  for (const k of list) {
    if (checks++ > maxChecks) { active.add(k); continue; }
    const x = k % N;
    for (const o of NB) {
      const n = k + o;
      if (n < 0 || n >= N * N) continue;
      if ((o === 1 && x === N - 1) || (o === -1 && x === 0)) continue;
      const diff = surf[k] - surf[n];
      if (diff <= LOOSE_LIM + RELAX_EPS) continue;
      if (looseT[k] > 0.002) {
        const m = Math.min(looseT[k], (diff - LOOSE_LIM) * 0.5);
        const t = looseType[k];
        looseT[k] -= m;
        refreshCell(k);
        markActive(k);
        depositLoose(n, t, m);
      } else if (diff > NAT_LIM + RELAX_EPS) {
        const tmp = zeroLoad();
        const m = removeTop(k, (diff - NAT_LIM) * 0.5 + 0.05, tmp, null);
        depositLoose(n, LAYERS.indexOf(dominantOf(tmp)), m);
      }
    }
  }
}

for (let z = 0; z < N; z++) {
  for (let x = 0; x < N; x++) {
    const k = z * N + x;
    thick.mutterboden[k] = 0.35 + 0.15 * Math.sin(x * 0.13) * Math.cos(z * 0.11);
    thick.untergrund[k] = 2.6;
    shade[k] = 0.92 + 0.16 * hash2(x * 1.3, z * 2.1);
    const wx = x * CELL, wz = z * CELL;
    if (wx >= 52 && wx <= 70 && wz >= 48 && wz <= 66) thick.kies[k] = 0.8;   // Kieshaufen
    refreshCell(k);
  }
}

function topColor(k) {
  if (looseT[k] > 0.02) return TINT[LAYERS[looseType[k]]];
  for (const L of LAYERS) if (thick[L][k] > 0.01) return TINT[L];
  return TINT.untergrund;
}

function heightAt(x, z) {
  const fx = clamp(x / CELL, 0, N - 1.001);
  const fz = clamp(z / CELL, 0, N - 1.001);
  const x0 = Math.floor(fx), z0 = Math.floor(fz);
  const tx = fx - x0, tz = fz - z0;
  const h00 = surf[z0 * N + x0], h10 = surf[z0 * N + x0 + 1];
  const h01 = surf[(z0 + 1) * N + x0], h11 = surf[(z0 + 1) * N + x0 + 1];
  return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
}

function cellsInRadius(x, z, r) {
  const out = [];
  const cx = Math.round(x / CELL), cz = Math.round(z / CELL);
  const rc = Math.ceil(r / CELL);
  for (let dz = -rc; dz <= rc; dz++) {
    for (let dx = -rc; dx <= rc; dx++) {
      const px = cx + dx, pz = cz + dz;
      if (px < 0 || pz < 0 || px >= N || pz >= N) continue;
      if ((px * CELL - x) ** 2 + (pz * CELL - z) ** 2 <= r * r) out.push(pz * N + px);
    }
  }
  return out;
}

// Geländemesh
const terrainGeo = new THREE.BufferGeometry();
const tPos = new Float32Array(N * N * 3);
const tUv = new Float32Array(N * N * 2);
const tCol = new Float32Array(N * N * 3);
const tIdx = [];
for (let z = 0; z < N; z++) {
  for (let x = 0; x < N; x++) {
    const k = z * N + x;
    tPos[3 * k] = x * CELL;
    tPos[3 * k + 2] = z * CELL;
    tUv[2 * k] = x * CELL * 0.5;
    tUv[2 * k + 1] = z * CELL * 0.5;
  }
}
for (let z = 0; z < N - 1; z++) {
  for (let x = 0; x < N - 1; x++) {
    const a = z * N + x, b = a + 1, c = a + N, d = c + 1;
    tIdx.push(a, c, b, b, c, d);
  }
}
terrainGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(tIdx), 1));
const posAttr = new THREE.BufferAttribute(tPos, 3);
posAttr.setUsage(THREE.DynamicDrawUsage);
const colAttr = new THREE.BufferAttribute(tCol, 3);
colAttr.setUsage(THREE.DynamicDrawUsage);
terrainGeo.setAttribute('position', posAttr);
terrainGeo.setAttribute('uv', new THREE.BufferAttribute(tUv, 2));
terrainGeo.setAttribute('color', colAttr);
const tNor = new Float32Array(N * N * 3);
const norAttr = new THREE.BufferAttribute(tNor, 3);
norAttr.setUsage(THREE.DynamicDrawUsage);
terrainGeo.setAttribute('normal', norAttr);

const earth = makeEarthTexture(512);
earth.map.anisotropy = earth.bump.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());   // Boden in der Ferne schärfer
const groundMat = new THREE.MeshStandardMaterial({ map: earth.map, bumpMap: earth.bump, bumpScale: 1.5, vertexColors: true, roughness: 0.95 });
const terrain = new THREE.Mesh(terrainGeo, groundMat);
terrain.receiveShadow = true;
terrain.frustumCulled = false;      // Begrenzung ändert sich beim Graben, Prüfung spart hier nichts
scene.add(terrain);

function rebuildTerrain() {
  if (dirty.x0 > dirty.x1) return;
  const x0 = Math.max(0, dirty.x0 - 1), x1 = Math.min(N - 1, dirty.x1 + 1);
  const z0 = Math.max(0, dirty.z0 - 1), z1 = Math.min(N - 1, dirty.z1 + 1);
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const k = z * N + x;
      tPos[3 * k + 1] = surf[k];
      const c = topColor(k);
      const s = shade[k] * (looseT[k] > 0.02 ? 1.06 : 1);
      tCol[3 * k] = c.r * s; tCol[3 * k + 1] = c.g * s; tCol[3 * k + 2] = c.b * s;
      // Normale direkt aus dem Höhenraster
      const hl = surf[k - (x > 0 ? 1 : 0)], hr = surf[k + (x < N - 1 ? 1 : 0)];
      const hd = surf[k - (z > 0 ? N : 0)], hu = surf[k + (z < N - 1 ? N : 0)];
      const nx = hl - hr, ny = 2 * CELL, nz = hd - hu;
      const inv = 1 / Math.hypot(nx, ny, nz);
      tNor[3 * k] = nx * inv; tNor[3 * k + 1] = ny * inv; tNor[3 * k + 2] = nz * inv;
    }
  }
  // Nur die geänderten Zeilen an die Grafikkarte schicken
  const start = z0 * N * 3, count = (z1 - z0 + 1) * N * 3;
  for (const a of [posAttr, colAttr, norAttr]) {
    if (a.addUpdateRange) { a.clearUpdateRanges(); a.addUpdateRange(start, count); }
    a.needsUpdate = true;
  }
  dirty.x0 = N; dirty.x1 = -1; dirty.z0 = N; dirty.z1 = -1;
}
rebuildTerrain();

// ---------- Hilfsfunktionen für Bauteile ----------
function addBox(parent, size, pos, mat, cast = false) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), mat);
  m.position.set(pos[0], pos[1], pos[2]);
  m.castShadow = cast;
  parent.add(m);
  return m;
}
function addCyl(parent, radius, length, pos, mat, axis = 'y', cast = true, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, seg), mat);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(pos[0], pos[1], pos[2]);
  m.castShadow = cast;
  parent.add(m);
  return m;
}
function addHose(parent, points, radius, mat) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])));
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, radius, 8, false), mat);
  m.castShadow = true;
  parent.add(m);
  return m;
}
const _Z = new THREE.Vector3(0, 0, 1);
const _Y = new THREE.Vector3(0, 1, 0);
// Kastenträger zwischen zwei Punkten (für Ausleger und Stiel)
function addBeam(parent, p0, p1, w, h, mat) {
  const a = new THREE.Vector3(...p0), b = new THREE.Vector3(...p1);
  const d = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d.length()), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(_Z, d.normalize());
  m.castShadow = true;
  parent.add(m);
  return m;
}
const outsideOnly = m => { m.layers.set(1); return m; };   // nur in der Außenansicht sichtbar

// ---------- Materialien ----------
const yellow = new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.45, metalness: 0.1 });
const yellowDark = new THREE.MeshStandardMaterial({ color: 0xc99400, roughness: 0.5, metalness: 0.1 });
const dark = new THREE.MeshStandardMaterial({ color: 0x25282d, roughness: 0.85 });
const graphite = new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.7, metalness: 0.2 });
const rubber = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.95 });
const steel = new THREE.MeshStandardMaterial({ color: 0x8a9199, roughness: 0.35, metalness: 0.7 });
const wornSteel = new THREE.MeshStandardMaterial({ color: 0x6d6a64, roughness: 0.6, metalness: 0.6 });
const chrome = new THREE.MeshStandardMaterial({ color: 0xd5dae0, roughness: 0.18, metalness: 0.95 });
const hoseMat = new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.7 });
const cylMat = new THREE.MeshStandardMaterial({ color: 0x2d3137, roughness: 0.4, metalness: 0.6 });
const glass = new THREE.MeshStandardMaterial({ color: 0x1f2c3a, roughness: 0.08, metalness: 0.85, transparent: true, opacity: 0.85 });
const lamp = new THREE.MeshStandardMaterial({ color: 0xfff4d0, emissive: 0xffe9a8, emissiveIntensity: 0.6 });
const redLamp = new THREE.MeshStandardMaterial({ color: 0xaa1111, emissive: 0x660000, emissiveIntensity: 0.6 });
const beaconMat = new THREE.MeshStandardMaterial({ color: 0xff7a00, emissive: 0xff5500, emissiveIntensity: 0.5 });
const ventMat = new THREE.MeshStandardMaterial({ map: makeGrilleTexture(8, '#1a1c1f', '#3d4248'), roughness: 0.8 });
const trackMats = [
  new THREE.MeshStandardMaterial({ map: makeTrackTexture(), roughness: 0.9 }),
  new THREE.MeshStandardMaterial({ map: makeTrackTexture(), roughness: 0.9 }),
];
const looseMat = new THREE.MeshStandardMaterial({ map: earth.map, color: 0x6b4e33, roughness: 1 });

// ---------- Umgebung ----------
// Wiese rund um die Baustelle, mit Aussparung, damit sie nicht in tiefen Gruben durchscheint
const grassShape = new THREE.Shape();
grassShape.moveTo(-420, 420); grassShape.lineTo(WORLD + 420, 420); grassShape.lineTo(WORLD + 420, -WORLD - 420); grassShape.lineTo(-420, -WORLD - 420); grassShape.closePath();
const grassHole = new THREE.Path();
grassHole.moveTo(0.3, -0.3); grassHole.lineTo(0.3, -(WORLD - 0.8)); grassHole.lineTo(WORLD - 0.8, -(WORLD - 0.8)); grassHole.lineTo(WORLD - 0.8, -0.3); grassHole.closePath();
grassShape.holes.push(grassHole);
const grass = new THREE.Mesh(
  new THREE.ShapeGeometry(grassShape).rotateX(-Math.PI / 2),   // Form-y wird zu -z
  new THREE.MeshStandardMaterial({ color: 0x6d8f4a, roughness: 1 })
);
grass.position.set(0, -0.8, 0);
grass.receiveShadow = true;
scene.add(grass);

const hall = new THREE.Mesh(
  new THREE.BoxGeometry(18, 7, 11),
  new THREE.MeshStandardMaterial({ map: makeCorrugatedTexture('#eceee9', '#a7adb3'), roughness: 0.55, metalness: 0.2 })
);
hall.position.set(WORLD + 22, 2.7, WORLD / 2 + 4);
hall.castShadow = hall.receiveShadow = true;
scene.add(hall);

// Baucontainer
const containerTex = makeCorrugatedTexture('#2e5d8a', '#244a70');
containerTex.repeat.set(6, 1);
const containerMat = new THREE.MeshStandardMaterial({ map: containerTex, roughness: 0.6, metalness: 0.3 });
for (let i = 0; i < 2; i++) {
  const ct = new THREE.Mesh(new THREE.BoxGeometry(6, 2.6, 2.4), containerMat);
  ct.position.set(8 + i * 6.3, heightAt(8, 70) + 1.3, 70);
  ct.castShadow = ct.receiveShadow = true;
  scene.add(ct);
}

// Absteckung der Baugrube: Holzpflöcke mit rot-weißer Spitze
const stakes = new THREE.Group();
scene.add(stakes);
const stakeMat = new THREE.MeshStandardMaterial({ color: 0xc9a46a, roughness: 0.9 });
const stakeTop = new THREE.MeshStandardMaterial({ color: 0xd22a2a, roughness: 0.6 });
for (const [sx, sz] of [[36.5, 31], [43.5, 31], [36.5, 37], [43.5, 37]]) {
  const y = heightAt(sx, sz);
  addBox(stakes, [0.06, 0.8, 0.06], [sx, y + 0.4, sz], stakeMat, true);
  addBox(stakes, [0.07, 0.15, 0.07], [sx, y + 0.83, sz], stakeTop);
}

const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 3, 6);
const crownGeo = new THREE.ConeGeometry(2.2, 5, 7);
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 1 });
const crownMat = new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 1 });
const forest = new THREE.Group();            // alle Bäume in einer Gruppe, wird später zu zwei Meshes verschmolzen
scene.add(forest);
for (let i = 0; i < 40; i++) {
  const a = Math.random() * Math.PI * 2;
  const r = 90 + Math.random() * 120;
  const x = WORLD / 2 + Math.cos(a) * r, z = WORLD / 2 + Math.sin(a) * r;
  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  trunk.position.set(x, 0.7, z);
  const crown = new THREE.Mesh(crownGeo, crownMat);
  crown.position.set(x, 4.7, z);
  trunk.castShadow = crown.castShadow = true;
  forest.add(trunk, crown);
}

// ---------- Kettenbagger ----------
// Koordinaten: +Z = vorne, +Y = oben, +X = links (Fahrerseite). Ausleger rechts neben der Kabine.
const CAB_X = 0.8;
const BOOM_X = -0.2;
const TRACK_X = 1.2;

const chassis = new THREE.Group();
chassis.rotation.order = 'YXZ';

// Unterwagen: Ketten, Laufwerksrahmen, Antriebsrad hinten, Leitrad vorne, Drehverbindung
for (const [i, sx] of [[0, TRACK_X], [1, -TRACK_X]]) {
  const side = Math.sign(sx);
  addBox(chassis, [0.6, 0.84, 3.56], [sx, 0.42, 0], trackMats[i], true);
  addCyl(chassis, 0.42, 0.6, [sx, 0.42, 1.78], trackMats[i], 'x', true, 20);
  addCyl(chassis, 0.42, 0.6, [sx, 0.42, -1.78], trackMats[i], 'x', true, 20);
  addCyl(chassis, 0.3, 0.64, [sx, 0.42, -1.78], graphite, 'x');      // Antriebsrad mit Fahrmotor
  addCyl(chassis, 0.2, 0.7, [sx - side * 0.05, 0.42, -1.78], dark, 'x');
  addCyl(chassis, 0.28, 0.64, [sx, 0.42, 1.78], graphite, 'x');      // Leitrad
  addBox(chassis, [0.36, 0.42, 3.3], [sx - side * 0.46, 0.5, 0], dark, true);   // Laufwerksrahmen
  for (let r = -1; r <= 1; r++) addCyl(chassis, 0.1, 0.2, [sx - side * 0.33, 0.14, r * 1.05], steel, 'x'); // Laufrollen
  addCyl(chassis, 0.08, 0.2, [sx - side * 0.33, 0.84, 0.5], steel, 'x');  // Stützrollen
  addCyl(chassis, 0.08, 0.2, [sx - side * 0.33, 0.84, -0.6], steel, 'x');
}
addBox(chassis, [1.6, 0.45, 2.4], [0, 0.62, 0], dark, true);
addCyl(chassis, 0.95, 0.18, [0, 0.95, 0], graphite, 'y', true, 32);

// Oberwagen (Drehkranz)
const upper = new THREE.Group();
upper.position.y = 1.05;
chassis.add(upper);
addBox(upper, [2.9, 0.22, 3.9], [0, 0.11, -0.65], dark, true);                   // Grundrahmen
addBox(upper, [0.85, 0.93, 1.9], [-1.025, 0.685, 0.35], yellow, true);           // Tank-/Werkzeugraum rechts vorne
addBox(upper, [0.02, 0.8, 0.02], [-1.46, 0.7, 0.35], dark);                      // Türfuge
addBox(upper, [0.03, 0.06, 0.25], [-1.47, 0.85, 0.7], steel);                    // Türgriff
addBox(upper, [2.9, 1.08, 1.5], [0, 0.76, -1.35], yellow, true);                 // Motorhaube
addBox(upper, [1.6, 0.02, 0.9], [-0.4, 1.31, -1.35], ventMat);                   // Lüftungsgitter oben
addBox(upper, [0.02, 0.6, 1.0], [-1.46, 0.75, -1.35], ventMat);                  // Seitengitter
addBox(upper, [2.9, 1.0, 0.5], [0, 0.72, -2.35], graphite, true);                // Gegengewicht
const cwGeo = new THREE.CylinderGeometry(1.45, 1.45, 1.0, 32, 1, false, Math.PI / 2, Math.PI);
const cw = new THREE.Mesh(cwGeo, graphite);
cw.scale.z = 0.35;
cw.position.set(0, 0.72, -2.6);
cw.castShadow = true;
upper.add(cw);
for (let i = 0; i < 3; i++) addBox(upper, [2.4, 0.03, 0.03], [0, 0.45 + i * 0.25, -3.11], dark); // Rippen
addCyl(upper, 0.07, 0.6, [-0.9, 1.6, -1.05], chrome);                            // Auspuff
addCyl(upper, 0.09, 0.05, [-0.9, 1.92, -1.05], dark);
addCyl(upper, 0.11, 0.35, [-0.45, 1.47, -0.95], dark);                           // Luftansaugung
addCyl(upper, 0.13, 0.08, [-0.45, 1.68, -0.95], dark);
// Geländer und Tritte
for (const z of [-0.5, 1.2]) addCyl(upper, 0.02, 0.4, [-1.4, 1.35, z], yellowDark, 'y', false);
addCyl(upper, 0.02, 1.7, [-1.4, 1.55, 0.35], yellowDark, 'z', false);
for (const z of [-2.0, -0.7]) addCyl(upper, 0.02, 0.4, [1.4, 1.5, z], yellowDark, 'y', false);
addCyl(upper, 0.02, 1.3, [1.4, 1.7, -1.35], yellowDark, 'z', false);
addBox(upper, [0.3, 0.04, 0.45], [1.55, 0.05, 0.6], steel, true);                // Tritt unter der Tür
addBox(upper, [0.9, 0.55, 0.7], [BOOM_X, 0.45, 0.85], dark, true);               // Auslegerlagerbock
addBox(upper, [0.95, 0.3, 0.35], [BOOM_X, 0.25, 1.4], dark, true);               // Lagerbock Auslegerzylinder

// Kabine (Außenhülle nur in der Außenansicht, damit der Blick aus der Kabine frei bleibt)
const cab = new THREE.Group();
cab.position.set(CAB_X, 0, 0);
upper.add(cab);
[
  addBox(cab, [1.0, 1.73, 0.06], [0, 1.085, -0.42], yellow, true),               // Rückwand
  addBox(cab, [1.08, 0.08, 1.78], [0, 1.99, 0.4], yellow, true),                 // Dach
  addBox(cab, [1.0, 0.32, 0.06], [0, 0.38, 1.22], yellow, true),                 // Frontblende unten
  addBox(cab, [0.06, 0.4, 1.7], [0.5, 0.42, 0.4], yellow, true),                 // Seitenblende links
  addBox(cab, [0.06, 0.4, 1.7], [-0.5, 0.42, 0.4], yellow, true),                // Seitenblende rechts
  addBox(cab, [0.96, 1.35, 0.02], [0, 1.25, 1.24], glass),                       // Frontscheibe
  addBox(cab, [0.02, 1.35, 1.6], [0.51, 1.25, 0.4], glass),                      // Türscheibe
  addBox(cab, [0.02, 1.35, 1.6], [-0.51, 1.25, 0.4], glass),                     // Seitenscheibe rechts
  addBox(cab, [0.02, 0.9, 0.02], [0.2, 1.2, 1.26], dark),                        // Scheibenwischer
  addBox(cab, [0.03, 0.15, 0.25], [0.53, 1.1, 0.0], steel),                      // Türgriff
  addBox(cab, [0.14, 0.08, 0.06], [-0.3, 2.06, 1.2], lamp),                      // Arbeitsscheinwerfer
  addBox(cab, [0.14, 0.08, 0.06], [0.3, 2.06, 1.2], lamp),
  addCyl(cab, 0.1, 0.14, [0.3, 2.1, -0.2], beaconMat),                           // Rundumleuchte
  addBox(cab, [0.05, 0.28, 0.18], [0.62, 1.6, 1.15], dark),                      // Außenspiegel
  addCyl(cab, 0.012, 0.15, [0.56, 1.6, 1.15], dark, 'x'),
].forEach(outsideOnly);
for (const [x, z] of [[0.48, 1.22], [-0.48, 1.22], [0.48, -0.4], [-0.48, -0.4]]) {
  outsideOnly(addBox(cab, [0.06, 1.73, 0.06], [x, 1.085, z], dark, true));      // Kabinensäulen
}

// Ausleger (Monoblock mit Knick)
const boomPivot = new THREE.Group();
boomPivot.position.set(BOOM_X, 0.75, 0.95);
upper.add(boomPivot);
const BOOM_APEX = [0, 0.95, 2.6];
addBeam(boomPivot, [0, 0, -0.1], BOOM_APEX, 0.5, 0.62, yellow);
addBeam(boomPivot, BOOM_APEX, [0, 0, BOOM_LEN + 0.1], 0.46, 0.52, yellow);
addBeam(boomPivot, [0, 0.33, 0.2], [0, 1.27, 2.6], 0.52, 0.04, yellowDark);   // Obergurt
addCyl(boomPivot, 0.17, 0.62, [0, 0, 0], steel, 'x');                         // Fußbolzen
addCyl(boomPivot, 0.15, 0.56, [0, 0, BOOM_LEN], steel, 'x');                  // Stielbolzen
addBox(boomPivot, [0.75, 0.22, 0.3], [0, 0.32, 2.0], dark, true);             // Anlenkung Auslegerzylinder
addBox(boomPivot, [0.3, 0.35, 0.35], [0, 1.22, 2.25], dark, true);            // Anlenkung Stielzylinder
addBox(boomPivot, [0.14, 0.08, 0.08], [0, 1.0, 1.7], lamp);                   // Auslegerscheinwerfer
for (const sx of [-0.13, -0.05, 0.05, 0.13]) {                                // Hydraulikschläuche am Ausleger
  addHose(boomPivot, [[sx, 0.42, 0.1], [sx, 1.15, 1.9], [sx, 1.32, 2.8], [sx, 0.85, 4.0], [sx * 1.5, 0.35, BOOM_LEN - 0.1]], 0.028, hoseMat);
}
for (const sx of [-0.05, 0.05]) {                                             // Schläuche zum Löffelzylinder
  addHose(boomPivot, [[sx, 0.35, BOOM_LEN - 0.1], [sx, 0.5, BOOM_LEN + 0.15], [sx, 0.55, BOOM_LEN + 0.45]], 0.025, hoseMat);
}

// Stiel
const stickPivot = new THREE.Group();
stickPivot.position.set(0, 0, BOOM_LEN);
boomPivot.add(stickPivot);
addBeam(stickPivot, [0, 0.6, -0.6], [0, 0, 0], 0.36, 0.45, yellow);          // Stielschwinge (Anlenkung)
addBeam(stickPivot, [0, 0.05, -0.1], [0, 0, STICK_LEN], 0.36, 0.48, yellow);
addBox(stickPivot, [0.3, 0.25, 0.3], [0, 0.35, 0.45], dark, true);            // Anlenkung Löffelzylinder
addCyl(stickPivot, 0.13, 0.5, [0, 0, STICK_LEN], steel, 'x');                 // Löffelbolzen
addCyl(stickPivot, 0.1, 0.5, [0, 0.1, STICK_LEN - 0.4], steel, 'x');          // Bolzen Umlenkhebel
for (const sx of [-0.05, 0.05]) {
  addHose(stickPivot, [[sx, 0.55, 0.0], [sx, 0.42, 0.35], [sx, 0.38, 0.5]], 0.025, hoseMat);
}

// Löffel: Schale mit Rücken, Boden und Schneide. Öffnung zeigt zur Kabine (–Y) und zum Stiel.
// Profilpunkte (u = entlang Stiel, v = quer). Schneide bei H, Zähne Richtung Kabine.
const BUCKET_OUTER = [[-0.05, 0.05], [0.1, 0.35], [0.55, 0.42], [0.95, 0.3], [1.18, 0.0], [1.22, -0.35], [1.08, -0.68], [0.82, -0.88]];
const BUCKET_C = [0.72, -0.12];
function bucketShape(withInner) {
  const sh = new THREE.Shape();
  const o = BUCKET_OUTER;
  sh.moveTo(o[0][0], o[0][1]);
  sh.splineThru(o.slice(1).map(p => new THREE.Vector2(p[0], p[1])));
  if (withInner) {
    const inner = o.map(([u, v]) => [BUCKET_C[0] + (u - BUCKET_C[0]) * 0.9, BUCKET_C[1] + (v - BUCKET_C[1]) * 0.9]).reverse();
    sh.lineTo(inner[0][0], inner[0][1]);
    sh.splineThru(inner.slice(1).map(p => new THREE.Vector2(p[0], p[1])));
  }
  sh.closePath();
  return sh;
}
function extrudeProfile(shape, depth) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 20 });
  g.rotateY(-Math.PI / 2);    // Profil liegt danach in der Y-Z-Ebene, Breite entlang X
  return g;
}
const bucketPivot = new THREE.Group();
bucketPivot.position.set(0, 0, STICK_LEN);
stickPivot.add(bucketPivot);
const shellGeo = extrudeProfile(bucketShape(true), BUCKET_W);
shellGeo.translate(BUCKET_W / 2, 0, 0);
const shell = new THREE.Mesh(shellGeo, wornSteel);
shell.castShadow = true;
bucketPivot.add(shell);
const sideGeo = extrudeProfile(bucketShape(false), 0.04);
const sideL = new THREE.Mesh(sideGeo, yellow);
sideL.position.x = BUCKET_W / 2 + 0.04;
const sideR = new THREE.Mesh(sideGeo, yellow);
sideR.position.x = -BUCKET_W / 2;
sideL.castShadow = sideR.castShadow = true;
bucketPivot.add(sideL, sideR);
addBox(bucketPivot, [0.5, 0.3, 0.3], [0, 0.32, 0.05], dark, true);           // Löffelaufnahme
const TEETH_DIR = new THREE.Vector3(0, -0.61, -0.79).normalize();
const lip = addBox(bucketPivot, [BUCKET_W + 0.04, 0.05, 0.18], [0, -0.92, 0.76], steel, true); // Schneide
lip.quaternion.setFromUnitVectors(_Z, TEETH_DIR);
for (let i = -2; i <= 2; i++) {
  const tooth = addBox(bucketPivot, [0.09, 0.07, 0.22], [i * 0.21, -0.94, 0.74], dark, true);
  tooth.quaternion.setFromUnitVectors(_Z, TEETH_DIR);
}
const tip = new THREE.Object3D();             // Zahnspitzen (Schneidkante)
tip.position.set(0, -0.99, 0.68);
bucketPivot.add(tip);
const mouthPoint = new THREE.Object3D();      // Mitte der Löffelöffnung
mouthPoint.position.set(0, -0.42, 0.39);
bucketPivot.add(mouthPoint);
const MOUTH_DIR = new THREE.Vector3(0, -0.66, -0.75).normalize();
const linkPin = new THREE.Object3D();         // Anlenkpunkt Löffelzylinder
linkPin.position.set(0, 0.45, 0.12);
bucketPivot.add(linkPin);

// Erdladung im Löffel: unregelmäßiger Klumpen
const clumpGeo = new THREE.IcosahedronGeometry(1, 2);
{
  const p = clumpGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const f = 0.85 + 0.3 * hash2(p.getX(i) * 7.1, p.getY(i) * 3.3 + p.getZ(i) * 5.7);
    p.setXYZ(i, p.getX(i) * f, p.getY(i) * f * 0.7, p.getZ(i) * f);
  }
  clumpGeo.computeVertexNormals();
}
const loadMesh = new THREE.Mesh(clumpGeo, looseMat);
loadMesh.visible = false;
loadMesh.castShadow = true;
loadMesh.userData.keep = true;
bucketPivot.add(loadMesh);

// Hydraulikzylinder (werden jedes Bild zwischen ihren Anlenkpunkten neu ausgerichtet)
function anchor(parent, x, y, z) { const o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o; }
const cylinders = [];
function addCylinder(a, b, r, rodFrac = 0.55) {
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 14), cylMat);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, 1, 10), chrome);
  barrel.castShadow = rod.castShadow = true;
  scene.add(barrel, rod);
  cylinders.push({ a, b, barrel, rod, rodFrac, bar: false });
}
function addLink(a, b, w) {
  const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 1, w * 0.6), steel);
  bar.castShadow = true;
  scene.add(bar);
  cylinders.push({ a, b, barrel: bar, rod: null, bar: true });
}
for (const s of [-1, 1]) {
  addCylinder(anchor(upper, BOOM_X + s * 0.33, 0.3, 1.45), anchor(boomPivot, s * 0.33, 0.32, 2.0), 0.1);     // Auslegerzylinder
}
addCylinder(anchor(boomPivot, 0, 1.35, 2.25), anchor(stickPivot, 0, 0.6, -0.6), 0.095);                       // Stielzylinder
const bucketJoint = anchor(stickPivot, 0, 0, 0);
addCylinder(anchor(stickPivot, 0, 0.42, 0.45), bucketJoint, 0.085);                                           // Löffelzylinder
addLink(anchor(stickPivot, 0, 0.1, STICK_LEN - 0.4), bucketJoint, 0.1);                                       // Umlenkhebel

const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _pm = new THREE.Vector3();
function placeSegment(mesh, p0, p1) {
  const d = new THREE.Vector3().subVectors(p1, p0);
  const len = d.length();
  mesh.position.copy(p0).addScaledVector(d, 0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_Y, d.normalize());
}
function updateCylinders() {
  // Gelenkpunkt Löffelzylinder/Umlenkhebel folgt dem Löffel
  linkPin.getWorldPosition(_pa);
  bucketJoint.parent.worldToLocal(bucketJoint.position.copy(_pa));
  bucketJoint.updateMatrixWorld();
  for (const c of cylinders) {
    c.a.getWorldPosition(_pa);
    c.b.getWorldPosition(_pb);
    if (c.bar) { placeSegment(c.barrel, _pa, _pb); continue; }
    _pm.lerpVectors(_pa, _pb, c.rodFrac);
    placeSegment(c.barrel, _pa, _pm);
    placeSegment(c.rod, _pm, _pb);
  }
}

// Schläuche vom Oberwagen zum Auslegerfuß
for (const sx of [-0.12, 0.0, 0.12]) {
  addHose(upper, [[BOOM_X + sx - 0.3, 0.3, -0.3], [BOOM_X + sx, 0.95, 0.2], [BOOM_X + sx, 1.15, 0.9]], 0.028, hoseMat);
}

// Kabineninnenraum: Säulen, Fensterrahmen, Fahrhebel, Monitor
const cabAnchor = new THREE.Group();
cabAnchor.position.set(CAB_X, 1.45, 0.45);
upper.add(cabAnchor);
camera.rotation.order = 'YXZ';
camera.rotation.set(-0.45, Math.PI, 0);
cabAnchor.add(camera);
addBox(cabAnchor, [0.06, 1.6, 0.06], [0.47, 0, 0.77], dark);
addBox(cabAnchor, [0.06, 1.6, 0.06], [-0.47, 0, 0.77], dark);
addBox(cabAnchor, [0.94, 0.04, 0.04], [0, -0.75, 0.79], dark);               // Rahmen zwischen Ober- und Unterscheibe
addBox(cabAnchor, [0.94, 0.06, 0.06], [0, 0.55, 0.77], dark);                // Dachrahmen
const levers = [];
for (const sx of [0.1, -0.1]) {
  const lv = new THREE.Group();
  lv.position.set(sx, -0.95, 0.55);
  addCyl(lv, 0.014, 0.45, [0, 0.22, 0], graphite, 'y', false, 8);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), dark);
  knob.position.y = 0.46;
  lv.add(knob);
  cabAnchor.add(lv);
  levers.push(lv);
}
const monCanvas = document.createElement('canvas');
monCanvas.width = 1024; monCanvas.height = 640;
const monCtx = monCanvas.getContext('2d');
const monTex = new THREE.CanvasTexture(monCanvas);
monTex.colorSpace = THREE.SRGBColorSpace;
monTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
// Monitor rechts vorne am Fenster, Bildfläche zeigt genau auf die Augen des Fahrers
const MON_POS = new THREE.Vector3(-0.32, -0.3, 0.62);
// Vorderseite (+Z) zeigt zum Auge, Oberkante bleibt oben
const monFacing = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), MON_POS, new THREE.Vector3(0, 1, 0)));
const monitor = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.1625), new THREE.MeshBasicMaterial({ map: monTex, toneMapped: false }));
monitor.position.copy(MON_POS);
monitor.quaternion.copy(monFacing);
monitor.userData.keep = true;
cabAnchor.add(monitor);
const bezel = addBox(cabAnchor, [0.285, 0.19, 0.025], [0, 0, 0], dark);
bezel.position.copy(MON_POS).addScaledVector(MON_POS.clone().normalize(), 0.014);
bezel.quaternion.copy(monFacing);
addCyl(cabAnchor, 0.012, 0.32, [-0.36, -0.52, 0.66], graphite, 'y', false, 8);   // Halterung

// Kabineninnenraum für den Rundumblick (VR): Boden, Dachhimmel, Rückwand, Sitz, Konsolen mit Joysticks
const interiorMat = new THREE.MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.9 });
const headliner = new THREE.MeshStandardMaterial({ color: 0x8b8f94, roughness: 0.95 });
const seatMat = new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.95 });
const redMat = new THREE.MeshStandardMaterial({ color: 0xc0151a, roughness: 0.5 });
addBox(cabAnchor, [0.94, 0.04, 1.66], [0, -1.21, -0.04], rubber);            // Boden
addBox(cabAnchor, [0.94, 0.04, 1.66], [0, 0.5, -0.04], headliner);           // Dachhimmel
addBox(cabAnchor, [0.6, 0.02, 0.5], [0, 0.47, 0.3], glass);                  // Dachfenster
addBox(cabAnchor, [0.94, 0.85, 0.04], [0, -0.8, -0.86], interiorMat);        // Rückwand unten
addBox(cabAnchor, [0.94, 0.18, 0.04], [0, 0.41, -0.86], interiorMat);        // Rückwand oben
addBox(cabAnchor, [0.94, 0.04, 0.04], [0, -0.37, -0.84], dark);              // Rahmen Heckscheibe
for (const sx of [0.47, -0.47]) {
  addBox(cabAnchor, [0.04, 0.42, 1.66], [sx, -1.0, -0.04], interiorMat);     // Seitenwand unten
  addBox(cabAnchor, [0.06, 1.7, 0.06], [sx, -0.36, -0.84], dark);            // hintere Säulen
  addBox(cabAnchor, [0.04, 0.06, 1.66], [sx, 0.45, -0.04], dark);            // Dachholm
}
addBox(cabAnchor, [0.06, 1.7, 0.06], [0.47, -0.36, -0.2], dark);             // Türsäule
addBox(cabAnchor, [0.03, 0.04, 0.18], [0.44, -0.55, 0.1], steel);            // Türgriff innen
addBox(cabAnchor, [0.5, 0.14, 0.5], [0, -0.82, -0.25], seatMat);             // Sitzfläche
addBox(cabAnchor, [0.5, 0.75, 0.12], [0, -0.42, -0.55], seatMat).rotation.x = -0.15; // Lehne
addBox(cabAnchor, [0.34, 0.2, 0.1], [0, 0.05, -0.64], seatMat);              // Kopfstütze
addBox(cabAnchor, [0.24, 0.36, 0.24], [0, -1.02, -0.25], dark);              // Sitzunterbau
addCyl(cabAnchor, 0.06, 0.35, [-0.4, -1.0, -0.78], redMat, 'y', false, 12);  // Feuerlöscher
const joys = [];
for (const sx of [0.34, -0.34]) {
  addBox(cabAnchor, [0.16, 0.42, 0.62], [sx, -0.95, -0.15], interiorMat);    // Konsole
  addBox(cabAnchor, [0.16, 0.05, 0.28], [sx, -0.72, -0.3], seatMat);         // Armauflage
  for (let b = 0; b < 3; b++) addBox(cabAnchor, [0.03, 0.015, 0.03], [sx + (b - 1) * 0.04, -0.735, -0.04], b === 0 ? redMat : steel);
  const j = new THREE.Group();
  j.position.set(sx, -0.74, 0.07);
  addBox(j, [0.06, 0.02, 0.06], [0, 0.005, 0], rubber);                      // Faltenbalg
  addCyl(j, 0.012, 0.14, [0, 0.07, 0], graphite, 'y', false, 8);
  addCyl(j, 0.028, 0.11, [0, 0.18, 0], dark, 'y', false, 10);                // Griff
  addBox(j, [0.02, 0.01, 0.02], [0, 0.24, 0.015], redMat);                   // Taste
  cabAnchor.add(j);
  joys.push(j);
}

scene.add(chassis);

// ---------- Kipper (Doppel-Vorderachse, Dreiachs-Hinterachse, Schüttgutmulde) ----------
// Lokale Achsen wie beim Bagger: +Z vorne, +X links.
const TRUCK = { x: 32.5, z: 27.7, bedZ: -1.7, bedHalfW: 1.15, bedHalfL: 2.95, floorY: 1.6, cap: 12 };
const truckWhite = new THREE.MeshStandardMaterial({ color: 0xf1f2f0, roughness: 0.35, metalness: 0.15 });
const truckBody = new THREE.MeshStandardMaterial({ color: 0xc4471d, roughness: 0.45, metalness: 0.25 });
const truckRim = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.3, metalness: 0.7 });
const grilleMat = new THREE.MeshStandardMaterial({ map: makeGrilleTexture(6, '#121416', '#9aa0a6'), roughness: 0.5, metalness: 0.4 });
const truckGroup = new THREE.Group();
scene.add(truckGroup);
const truckWheels = [];
function addWheel(x, z, width, dual) {
  const w = new THREE.Group();
  w.position.set(x, 0.52, z);
  const parts = dual ? [-0.17, 0.17] : [0];
  for (const off of parts) {
    addCyl(w, 0.52, width, [off, 0, 0], rubber, 'x', true, 24);
    addCyl(w, 0.3, width + 0.02, [off, 0, 0], truckRim, 'x', false, 16);
  }
  addCyl(w, 0.1, width + (dual ? 0.4 : 0.08), [0, 0, 0], dark, 'x', false, 10);
  truckGroup.add(w);
  truckWheels.push(w);
}
for (const z of [3.9, 2.2]) for (const x of [1.05, -1.05]) addWheel(x, z, 0.38, false);
for (const z of [-1.35, -2.7, -4.05]) for (const x of [1.0, -1.0]) addWheel(x, z, 0.3, true);
for (const x of [0.48, -0.48]) addBox(truckGroup, [0.22, 0.32, 9.0], [x, 0.95, -0.3], dark, true);   // Längsträger
for (const z of [3.9, 2.2, -1.35, -2.7, -4.05]) addCyl(truckGroup, 0.09, 2.0, [0, 0.52, z], dark, 'x', false, 8); // Achsen
// Fahrerhaus
addBox(truckGroup, [2.5, 2.3, 2.1], [0, 2.45, 3.6], truckWhite, true);
addBox(truckGroup, [2.4, 0.35, 1.6], [0, 3.75, 3.5], truckWhite, true);        // Dachaufbau
addBox(truckGroup, [2.2, 1.05, 0.03], [0, 3.05, 4.66], glass);                  // Frontscheibe
addBox(truckGroup, [2.4, 0.08, 0.35], [0, 3.65, 4.75], dark);                   // Sonnenblende
addBox(truckGroup, [1.75, 0.85, 0.04], [0, 1.98, 4.67], grilleMat);             // Kühlergrill
addBox(truckGroup, [2.5, 0.45, 0.32], [0, 1.08, 4.6], graphite, true);          // Stoßfänger
for (const s of [1, -1]) {
  addBox(truckGroup, [0.42, 0.14, 0.04], [s * 0.95, 1.18, 4.77], lamp);          // Scheinwerfer
  addBox(truckGroup, [0.02, 0.9, 1.0], [s * 1.26, 3.0, 4.0], glass);             // Seitenfenster
  addBox(truckGroup, [0.02, 1.6, 0.02], [s * 1.26, 2.3, 3.4], dark);             // Türfuge
  addCyl(truckGroup, 0.02, 0.35, [s * 1.42, 3.05, 4.45], dark, 'x', false, 6);   // Spiegelarm
  addBox(truckGroup, [0.07, 0.5, 0.24], [s * 1.6, 3.0, 4.45], dark);             // Spiegel
  addBox(truckGroup, [0.45, 0.05, 0.3], [s * 1.12, 0.62, 3.05], steel);          // Aufstiege
  addBox(truckGroup, [0.45, 0.05, 0.3], [s * 1.12, 1.0, 3.05], steel);
  addBox(truckGroup, [0.5, 0.06, 1.2], [s * 1.05, 1.15, 3.9], dark);             // Kotflügel vorne
  addBox(truckGroup, [0.5, 0.06, 1.2], [s * 1.05, 1.15, 2.2], dark);
  addBox(truckGroup, [0.75, 0.06, 3.6], [s * 1.0, 1.15, -2.7], dark);            // Kotflügel hinten
  addBox(truckGroup, [0.2, 0.12, 0.04], [s * 0.95, 0.98, -4.82], redLamp);       // Rückleuchten
  for (const y of [0.55, 0.85]) addBox(truckGroup, [0.04, 0.06, 1.6], [s * 1.24, y, -0.2], graphite); // Seitenschutz
}
addCyl(truckGroup, 0.32, 1.1, [1.0, 0.85, 0.7], truckRim, 'z', true, 16);       // Tank
addBox(truckGroup, [0.35, 0.45, 0.4], [-1.0, 0.9, 0.9], dark, true);            // Batteriekasten
addCyl(truckGroup, 0.09, 2.6, [-0.95, 2.6, 2.45], chrome, 'y', true, 10);        // Auspuff hinter dem Fahrerhaus
addBox(truckGroup, [2.2, 0.12, 0.1], [0, 0.55, -4.88], graphite);                // Unterfahrschutz hinten
// Mulde
addBox(truckGroup, [1.1, 0.18, 6.0], [0, 1.32, TRUCK.bedZ], dark, true);        // Hilfsrahmen
addBox(truckGroup, [2.4, 0.1, 6.0], [0, 1.55, TRUCK.bedZ], truckBody, true);    // Boden
for (const s of [1, -1]) {
  const wall = addBox(truckGroup, [0.06, 1.35, 6.0], [s * 1.22, 2.2, TRUCK.bedZ], truckBody, true);
  wall.rotation.z = s * -0.04;
  addBox(truckGroup, [0.1, 0.1, 6.0], [s * 1.25, 2.88, TRUCK.bedZ], truckBody);  // Oberkante
  for (let i = 0; i < 7; i++) addBox(truckGroup, [0.06, 1.3, 0.08], [s * 1.27, 2.2, TRUCK.bedZ - 2.7 + i * 0.9], truckBody, true); // Rippen
}
addBox(truckGroup, [2.5, 1.75, 0.08], [0, 2.43, TRUCK.bedZ + 3.0], truckBody, true);  // Stirnwand
addBox(truckGroup, [2.5, 0.06, 0.75], [0, 3.3, TRUCK.bedZ + 3.35], truckBody, true);  // Kabinenschutz
addBox(truckGroup, [2.5, 1.3, 0.08], [0, 2.2, TRUCK.bedZ - 3.02], truckBody, true);   // Heckklappe
addCyl(truckGroup, 0.05, 2.5, [0, 2.9, TRUCK.bedZ - 3.02], steel, 'x', false, 8);     // Klappenscharnier
addCyl(truckGroup, 0.1, 0.7, [0, 1.25, TRUCK.bedZ + 3.15], chrome, 'y', true, 10);    // Kippzylinder

// Ladung auf der Mulde als kleines Höhenfeld mit Schüttkegel
const TB_NX = 10, TB_NZ = 24;
const TB_DX = (TRUCK.bedHalfW * 2) / (TB_NX - 1), TB_DZ = (TRUCK.bedHalfL * 2) / (TB_NZ - 1);
const TB_LIM = Math.min(TB_DX, TB_DZ) * Math.tan(deg(36));
const tbH = new Float32Array(TB_NX * TB_NZ);
const truckFillGeo = new THREE.PlaneGeometry(TRUCK.bedHalfW * 2, TRUCK.bedHalfL * 2, TB_NX - 1, TB_NZ - 1);
truckFillGeo.rotateX(-Math.PI / 2);
const truckFillMat = new THREE.MeshStandardMaterial({ map: earth.map, color: 0x6b4e33, roughness: 1 });
const truckFill = new THREE.Mesh(truckFillGeo, truckFillMat);
truckFill.position.set(0, TRUCK.floorY, TRUCK.bedZ);
truckFill.castShadow = truckFill.receiveShadow = true;
truckFill.userData.keep = true;
truckGroup.add(truckFill);
// ---------- Statische Bauteile zusammenfassen (weniger Zeichenaufrufe) ----------
// Alle festen Teile mit gleichem Material innerhalb einer Baugruppe werden zu einem Mesh verschmolzen.
// Bewegliche Baugruppen (Oberwagen, Ausleger, Stiel, Löffel, Räder, Hebel) bleiben eigene Gruppen.
function mergeStatic(root) {
  const buckets = new Map();
  for (const c of [...root.children]) {
    if (c.isMesh && !c.isInstancedMesh && !c.userData.keep && c.children.length === 0 && c.geometry.attributes.position) {
      const key = `${c.material.uuid}|${c.layers.mask}|${c.castShadow}|${c.receiveShadow}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(c);
    } else if (c.children.length) {
      mergeStatic(c);
    }
  }
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    let total = 0;
    const parts = list.map(m => {
      m.updateMatrix();
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
      total += g.attributes.position.count;
      return g;
    });
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
    let o = 0;
    for (const g of parts) {
      const n = g.attributes.position.count;
      pos.set(g.attributes.position.array, o * 3);
      if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
      o += n;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    merged.computeBoundingSphere();
    const m0 = list[0];
    const mesh = new THREE.Mesh(merged, m0.material);
    mesh.layers.mask = m0.layers.mask;
    mesh.castShadow = m0.castShadow;
    mesh.receiveShadow = m0.receiveShadow;
    root.add(mesh);
    for (const m of list) root.remove(m);
  }
}

let truckLoad = 0;
let truckDelivered = 0;
let truckState = 'parked';
let truckMsg = '';
truckGroup.position.set(TRUCK.x, heightAt(TRUCK.x, TRUCK.z) - 0.02, TRUCK.z);
const drawCallsBefore = { chassis: 0, truck: 0 };
chassis.traverse(o => { if (o.isMesh) drawCallsBefore.chassis++; });
truckGroup.traverse(o => { if (o.isMesh) drawCallsBefore.truck++; });
mergeStatic(chassis);
mergeStatic(truckGroup);
mergeStatic(forest);
mergeStatic(stakes);

// PlaneGeometry nach rotateX: Zeile i liegt bei z = -halbeLänge + i*dz, Spalte j bei x = -halbeBreite + j*dx
function truckLocal(x, z) {
  return [x - truckGroup.position.x, z - truckGroup.position.z - TRUCK.bedZ];
}
function inTruckBed(x, z) {
  if (truckState !== 'parked') return false;
  const [lx, lz] = truckLocal(x, z);
  return Math.abs(lx) <= TRUCK.bedHalfW + 0.05 && Math.abs(lz) <= TRUCK.bedHalfL + 0.05;
}
function truckCell(lx, lz) {
  const j = clamp(Math.round((lx + TRUCK.bedHalfW) / TB_DX), 0, TB_NX - 1);
  const i = clamp(Math.round((lz + TRUCK.bedHalfL) / TB_DZ), 0, TB_NZ - 1);
  return i * TB_NX + j;
}
function truckSurface(x, z) {
  const [lx, lz] = truckLocal(x, z);
  return truckGroup.position.y + TRUCK.floorY + tbH[truckCell(lx, lz)];
}
function depositTruck(x, z, vol, type) {
  const [lx, lz] = truckLocal(x, z);
  const cells = [];
  for (let i = 0; i < TB_NZ; i++) for (let j = 0; j < TB_NX; j++) {
    const cx = -TRUCK.bedHalfW + j * TB_DX, cz = -TRUCK.bedHalfL + i * TB_DZ;
    if ((cx - lx) ** 2 + (cz - lz) ** 2 <= 0.45 * 0.45) cells.push(i * TB_NX + j);
  }
  if (!cells.length) cells.push(truckCell(lx, lz));
  const dh = vol / (cells.length * TB_DX * TB_DZ);
  for (const c of cells) tbH[c] = Math.min(1.7, tbH[c] + dh);
  truckLoad += vol;
  truckDelivered += vol;
  truckFillMat.color.copy(TINT[type]);
}
function relaxTruck() {
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < TB_NZ; i++) for (let j = 0; j < TB_NX; j++) {
      const k = i * TB_NX + j;
      const nbs = [];
      if (j < TB_NX - 1) nbs.push(k + 1);
      if (j > 0) nbs.push(k - 1);
      if (i < TB_NZ - 1) nbs.push(k + TB_NX);
      if (i > 0) nbs.push(k - TB_NX);
      for (const n of nbs) {
        const d = tbH[k] - tbH[n];
        if (d > TB_LIM) { const m = (d - TB_LIM) * 0.5; tbH[k] -= m; tbH[n] += m; }
      }
    }
  }
}
function updateTruckFill() {
  const p = truckFillGeo.attributes.position;
  for (let k = 0; k < TB_NX * TB_NZ; k++) p.setY(k, tbH[k] > 0.005 ? tbH[k] : -0.03);
  p.needsUpdate = true;
  truckFillGeo.computeVertexNormals();
}
function updateTruck(dt) {
  const speed = 5;
  let v = 0;
  if (truckState === 'parked' && truckLoad >= TRUCK.cap) {
    truckState = 'leaving';
    truckMsg = 'LKW voll – fährt ab';
    sound.event('horn');
  } else if (truckState === 'leaving') {
    v = speed;
    truckGroup.position.z += v * dt;
    if (truckGroup.position.z > WORLD + 40) {
      tbH.fill(0);
      truckLoad = 0;
      truckGroup.position.z = TRUCK.z - 70;
      truckState = 'arriving';
      truckMsg = 'Leerer LKW kommt';
    }
  } else if (truckState === 'arriving') {
    const rest = TRUCK.z - truckGroup.position.z;
    v = Math.min(speed, Math.max(0.6, rest * 0.6));
    truckGroup.position.z = Math.min(TRUCK.z, truckGroup.position.z + v * dt);
    if (rest < 0.02) { truckState = 'parked'; truckMsg = ''; v = 0; sound.event('airbrake'); }
  }
  for (const w of truckWheels) w.rotation.x += (v * dt) / 0.52;
  snd.truckSpeed = v;
  relaxTruck();
  updateTruckFill();
}
function hitsTruck(x, z) {
  return Math.abs(x - truckGroup.position.x) < 1.3 + 2.1 && Math.abs(z - (truckGroup.position.z - 0.1)) < 4.9 + 2.3;
}

// ---------- Erdbrocken (nur Optik) ----------
const MAX_PARTICLES = 240;
const particleMat = new THREE.MeshStandardMaterial({ color: 0x6b4e33, roughness: 1 });
const particles = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.06, 0), particleMat, MAX_PARTICLES);
particles.frustumCulled = false;
scene.add(particles);
const pPos = new Float32Array(MAX_PARTICLES * 3), pVel = new Float32Array(MAX_PARTICLES * 3);
const pAlive = new Uint8Array(MAX_PARTICLES);
let pNext = 0;
const _m4 = new THREE.Matrix4(), _zero = new THREE.Matrix4().makeScale(0, 0, 0);
for (let i = 0; i < MAX_PARTICLES; i++) particles.setMatrixAt(i, _zero);
function spawnParticle(p, vx, vy, vz) {
  const i = pNext; pNext = (pNext + 1) % MAX_PARTICLES;
  pAlive[i] = 1;
  pPos[3 * i] = p.x + (Math.random() - 0.5) * 0.4;
  pPos[3 * i + 1] = p.y + (Math.random() - 0.5) * 0.2;
  pPos[3 * i + 2] = p.z + (Math.random() - 0.5) * 0.4;
  pVel[3 * i] = vx + (Math.random() - 0.5) * 0.6;
  pVel[3 * i + 1] = vy + Math.random() * 0.3;
  pVel[3 * i + 2] = vz + (Math.random() - 0.5) * 0.6;
}
function updateParticles(dt) {
  for (let i = 0; i < MAX_PARTICLES; i++) {
    if (!pAlive[i]) continue;
    pVel[3 * i + 1] -= 9.81 * dt;
    pPos[3 * i] += pVel[3 * i] * dt;
    pPos[3 * i + 1] += pVel[3 * i + 1] * dt;
    pPos[3 * i + 2] += pVel[3 * i + 2] * dt;
    const x = pPos[3 * i], y = pPos[3 * i + 1], z = pPos[3 * i + 2];
    const floor = inTruckBed(x, z) ? truckSurface(x, z) : heightAt(x, z);
    if (y < floor) { pAlive[i] = 0; particles.setMatrixAt(i, _zero); continue; }
    _m4.makeTranslation(x, y, z);
    particles.setMatrixAt(i, _m4);
  }
  particles.instanceMatrix.needsUpdate = true;
}

// ---------- Zustand ----------
const load = zeroLoad();
const removed = zeroLoad();    // aus gewachsenem Boden in den Löffel genommen
const dumped = zeroLoad();     // auf das Gelände geschüttet (nicht in den LKW)
const loadTotal = () => LAYERS.reduce((s, L) => s + load[L], 0);

let heading = 0;
let swing = 0;
let boomElev = 0.32;
let stickRel = 1.3;
let bucketRel = 0.6;
let tipClearance = 0;
let mouthUp = 1;
let digResistance = 1;
let digging = false;
let spilling = false;

chassis.position.set(WORLD / 2, 0, WORLD / 2 - 14);

// ---------- Aufgaben ----------
const tasks = [
  { name: 'Mutterboden abtragen', goal: 30, pay: 300, progress: () => removed.mutterboden },
  { name: 'Aushub in den LKW laden', goal: 12, pay: 500, progress: () => truckDelivered },
  { name: 'Untergrund ausheben', goal: 40, pay: 600, progress: () => removed.untergrund },
  { name: 'Kies vom Haufen auf das Gelände bringen', goal: 15, pay: 900, progress: () => dumped.kies },
];
let taskIndex = 0;
let money = 0;

const moneyEl = document.getElementById('money');
const taskEl = document.getElementById('task');
const infoEl = document.getElementById('info');
const verEl = document.getElementById('ver');
if (verEl) verEl.textContent = `BauVR ${VERSION}`;

function dominantLoad() {
  return loadTotal() > 0.01 ? dominantOf(load) : null;
}
function bucketState() {
  if (digging) return 'gräbt';
  if (spilling) return 'kippt aus';
  if (loadTotal() > 0.02) return 'hält';
  return 'leer';
}
const padEl = document.getElementById('padinfo');
function updatePadInfo() {
  if (!padEl || !document.body.classList.contains('showhelp')) return;
  if (!padInfo) { padEl.textContent = 'Controller: keiner erkannt – einmal eine Taste drücken.'; return; }
  const a = padInfo.axes.map(v => v.toFixed(2)).join(' ');
  const b = padInfo.buttons.map((x, i) => (x.value > 0.1 ? `${i}:${x.value.toFixed(1)}` : null)).filter(Boolean).join(' ');
  const i = lastInput || {};
  const f = v => (v || 0).toFixed(2);
  padEl.textContent = `Controller: ${padInfo.id.slice(0, 40)} · Layout ${padInfo.mapping || 'unbekannt'} · Achsen ${a} · Tasten ${b || '-'}\n→ Drehen ${f(i.swing)} · Stiel ${f(i.stick)} · Ausleger ${f(i.boom)} · Löffel ${f(i.bucket)} · Kette L ${f(i.tl)} R ${f(i.tr)}`;
}
function updateHud() {
  updatePadInfo();
  moneyEl.textContent = `Verdienst: ${money} €`;
  const t = tasks[taskIndex];
  taskEl.textContent = t ? `${t.name}: ${t.progress().toFixed(1)} / ${t.goal} m³` : 'Alle Aufgaben erledigt';
  const dom = dominantLoad();
  infoEl.textContent = `Löffel ${tipClearance.toFixed(2)} m über Gelände · ${bucketState()} · Ladung ${loadTotal().toFixed(2)} / ${MAX_LOAD} m³${dom ? ` (${LABEL[dom]})` : ''} · LKW ${truckLoad.toFixed(1)} / ${TRUCK.cap} m³${truckMsg ? ' · ' + truckMsg : ''}`;
}
// Große Schrift, Balken statt Zahlenkolonnen, hoher Kontrast
function monBar(g, x, y, w, h, frac, color) {
  g.fillStyle = '#1d2b25';
  g.fillRect(x, y, w, h);
  g.fillStyle = color;
  g.fillRect(x, y, w * clamp(frac, 0, 1), h);
  g.strokeStyle = '#5f7a6e';
  g.lineWidth = 3;
  g.strokeRect(x, y, w, h);
}
function updateMonitor() {
  const g = monCtx, W = 1024, H = 640;
  g.fillStyle = '#07100c';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#17392a';
  g.fillRect(0, 0, W, 96);
  g.textBaseline = 'middle';
  g.fillStyle = '#ffffff';
  g.font = 'bold 50px sans-serif';
  g.textAlign = 'left';
  g.fillText(bucketState().toUpperCase(), 32, 50);
  g.textAlign = 'right';
  g.fillStyle = '#ffd54a';
  g.fillText(`${money} €`, W - 32, 50);
  g.textAlign = 'left';

  const lt = loadTotal();
  g.fillStyle = '#9fb8ad'; g.font = 'bold 40px sans-serif';
  g.fillText('LÖFFEL', 32, 150);
  g.fillStyle = '#ffffff'; g.font = 'bold 56px sans-serif'; g.textAlign = 'right';
  g.fillText(`${lt.toFixed(1)} m³`, W - 32, 150);
  g.textAlign = 'left';
  monBar(g, 32, 185, W - 64, 46, lt / MAX_LOAD, '#5bd38a');

  g.fillStyle = '#9fb8ad'; g.font = 'bold 40px sans-serif';
  g.fillText('HÖHE ZÄHNE', 32, 290);
  g.fillStyle = tipClearance < 0 ? '#ff7b6b' : '#ffffff'; g.font = 'bold 56px sans-serif'; g.textAlign = 'right';
  g.fillText(`${tipClearance >= 0 ? '+' : ''}${tipClearance.toFixed(2)} m`, W - 32, 290);
  g.textAlign = 'left';

  g.fillStyle = '#9fb8ad'; g.font = 'bold 40px sans-serif';
  g.fillText('LKW', 32, 380);
  g.fillStyle = '#ffffff'; g.font = 'bold 56px sans-serif'; g.textAlign = 'right';
  g.fillText(truckState === 'parked' ? `${truckLoad.toFixed(1)} / ${TRUCK.cap} m³` : 'unterwegs', W - 32, 380);
  g.textAlign = 'left';
  monBar(g, 32, 415, W - 64, 46, truckLoad / TRUCK.cap, '#f0a04b');

  const t = tasks[taskIndex];
  g.fillStyle = '#ffd54a'; g.font = 'bold 40px sans-serif';
  g.fillText(t ? `${t.name}` : 'Alle Aufgaben erledigt', 32, 525);
  if (t) { g.fillStyle = '#ffffff'; g.fillText(`${Math.floor(t.progress())} / ${t.goal} m³`, 32, 585); }
  if (vr.on) {
    g.fillStyle = '#8ab4f8'; g.font = '30px sans-serif'; g.textAlign = 'right';
    g.fillText(`Linse ${vr.lensMM} mm · Sitz ${(vr.seatZ * 100).toFixed(0)} cm${xr.session ? ' · Kamera' : ''}`, W - 32, 585);
    g.textAlign = 'left';
  }
  monTex.needsUpdate = true;
}
function updateLoadVisual() {
  const total = loadTotal();
  if (total <= 0.005) { loadMesh.visible = false; return; }
  loadMesh.visible = true;
  const f = clamp(total / MAX_LOAD, 0.03, 1);
  const s = 0.42 * Math.cbrt(f);
  loadMesh.scale.set(s, s, s);
  loadMesh.position.set(0, -0.12 - 0.12 * (1 - f), 0.72 - 0.1 * f);
  const c = TINT[dominantOf(load)];          // nicht dominantLoad(): das liefert unter 0,01 m³ null
  looseMat.color.copy(c);
  particleMat.color.copy(c);
}
function checkTasks() {
  const t = tasks[taskIndex];
  if (t && t.progress() >= t.goal) {
    money += t.pay;
    taskIndex++;
    sound.event('chime');
  }
}

// ---------- Bodenphysik am Löffel ----------
const tipW = new THREE.Vector3();
const lastTip = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _edge = new THREE.Vector3(), _mouthDir = new THREE.Vector3(), _mouthW = new THREE.Vector3(), _dir = new THREE.Vector3();
const _sp = new THREE.Vector3();

function bucketPhysics(dt) {
  tip.getWorldPosition(tipW);
  bucketPivot.getWorldQuaternion(_q);
  _edge.set(1, 0, 0).applyQuaternion(_q);
  _mouthDir.copy(MOUTH_DIR).applyQuaternion(_q);
  mouthPoint.getWorldPosition(_mouthW);
  mouthUp = _mouthDir.y;
  tipClearance = tipW.y - heightAt(tipW.x, tipW.z);
  digging = false;
  spilling = false;
  digResistance = 1;
  snd.cut = 0;
  snd.spill = 0;
  snd.toTruck = false;

  // 1) Schneiden: Zellen unter der Schneidkante werden bis auf Schneidenhöhe abgetragen
  const edgeCells = new Map();
  for (let s = 0; s < 7; s++) {
    const off = -BUCKET_W / 2 + 0.03 + s * ((BUCKET_W - 0.06) / 6);
    _sp.copy(tipW).addScaledVector(_edge, off);
    const k = cellAt(_sp.x, _sp.z);
    if (k < 0) continue;
    if (!edgeCells.has(k) || _sp.y < edgeCells.get(k)) edgeCells.set(k, _sp.y);
  }
  const cut = zeroLoad(), nat = zeroLoad();
  let total = 0;
  for (const [k, ey] of edgeCells) {
    if (surf[k] > ey + 0.01) total += removeTop(k, surf[k] - ey, cut, nat) * CELL_AREA;
  }
  if (total > 0) {
    digging = true;
    snd.cut = total / Math.max(dt, 0.001);
    const space = Math.max(0, MAX_LOAD - loadTotal());
    const into = Math.min(total, space);
    const frac = into / total;
    for (const L of LAYERS) {
      load[L] += cut[L] * frac;
      removed[L] += nat[L] * frac;
    }
    // Löffel voll: überschüssiges Material wird vor der Schneide hergeschoben
    if (frac < 1) {
      _dir.subVectors(tipW, lastTip).setY(0);
      if (_dir.lengthSq() < 1e-6) _dir.copy(TEETH_DIR).applyQuaternion(_q).setY(0);
      if (_dir.lengthSq() < 1e-6) _dir.set(1, 0, 0);
      _dir.normalize();
      const k = cellAt(tipW.x + _dir.x * 0.7, tipW.z + _dir.z * 0.7);
      for (const L of LAYERS) depositLoose(k, LAYERS.indexOf(L), (cut[L] * (1 - frac)) / CELL_AREA);
    }
    digResistance = space > 0.05 ? 0.55 : 0.3;
    if (Math.random() < 0.6) spawnParticle(tipW, 0, 1.2, 0);
  }

  // 2) Auskippen: zeigt die Öffnung nicht mehr nach oben, rutscht das Material heraus
  const lt = loadTotal();
  if (lt > 0.001 && tipClearance > 0.05 && mouthUp < SPILL_UP) {
    spilling = true;
    const rate = clamp((SPILL_UP - mouthUp) * 3.5, 0.15, 2.5);
    const amount = Math.min(lt, rate * dt);
    const frac = amount / lt;
    const px = _mouthW.x + _mouthDir.x * 0.2, pz = _mouthW.z + _mouthDir.z * 0.2;
    const toTruck = inTruckBed(px, pz);
    snd.spill = amount / Math.max(dt, 0.001);
    snd.toTruck = toTruck;
    const cells = toTruck ? null : cellsInRadius(px, pz, 0.6);
    for (const L of LAYERS) {
      const a = load[L] * frac;
      if (a <= 0) continue;
      load[L] -= a;
      if (toTruck) {
        depositTruck(px, pz, a, L);
      } else if (cells.length) {
        dumped[L] += a;
        const d = a / (cells.length * CELL_AREA);
        for (const k of cells) depositLoose(k, LAYERS.indexOf(L), d);
      }
    }
    const n = Math.min(4, Math.ceil(amount * 60));
    for (let i = 0; i < n; i++) spawnParticle(_mouthW, _mouthDir.x * 0.8, _mouthDir.y * 0.8, _mouthDir.z * 0.8);
  }
  lastTip.copy(tipW);
}

// ---------- Eingabe: Gamepad + Tastatur ----------
const keys = new Set();
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  keys.add(k);
  if (k === ' ') e.preventDefault();
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());

const deadzone = v => (Math.abs(v) < 0.12 ? 0 : v);
let prevView = false, prevVR = false, prevRec = false, prevHud = false, prevHelp = false, prevSnd = false, prevLensL = false, prevLensR = false, prevSeatUp = false, prevSeatDown = false;
// Feinfühligere Steuerung: kleine Auslenkung = langsame Bewegung, voll = volle Geschwindigkeit
const curve = v => Math.sign(v) * Math.pow(Math.abs(v), 1.5);
let padInfo = null;

// Befehle -1…1: tl/tr Kette links/rechts vor (+), swing rechts (+), boom heben (+),
// stick ausfahren (+), bucket einrollen (+) / auskippen (-)
function readInput() {
  const i = { tl: 0, tr: 0, swing: 0, boom: 0, stick: 0, bucket: 0, view: false, vrToggle: false, recenter: false, hudToggle: false, helpToggle: false, soundToggle: false };
  if (keys.has('arrowup')) { i.tl += 1; i.tr += 1; }
  if (keys.has('arrowdown')) { i.tl -= 1; i.tr -= 1; }
  if (keys.has('arrowleft')) { i.tl -= 1; i.tr += 1; }
  if (keys.has('arrowright')) { i.tl += 1; i.tr -= 1; }
  if (keys.has('d')) i.swing += 1;
  if (keys.has('a')) i.swing -= 1;
  if (keys.has('w')) i.stick += 1;
  if (keys.has('s')) i.stick -= 1;
  if (keys.has('k')) i.boom += 1;
  if (keys.has('i')) i.boom -= 1;
  if (keys.has('j')) i.bucket += 1;
  if (keys.has('l')) i.bucket -= 1;
  let view = keys.has('v');
  let vrBtn = keys.has('c');
  let recBtn = keys.has('r');
  let hudBtn = keys.has('n');
  let helpBtn = keys.has('h');
  let sndBtn = keys.has('m');

  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const pad = pads && Array.from(pads).find(p => p);
  if (pad) {
    const ax = n => curve(deadzone(pad.axes[n] || 0));
    padInfo = pad;
    const btn = n => (pad.buttons[n] ? pad.buttons[n].value : 0);
    // Fahrhebel: L2/R2 = Kette vor, L1/R1 = Kette zurück
    i.tl += btn(6) - btn(4);
    i.tr += btn(7) - btn(5);
    i.swing += ax(0);                       // linker Stick links/rechts: Oberwagen drehen
    if (SAE_PATTERN) {
      i.boom += ax(1);                      // SAE: linker Stick vor = Ausleger senken
      i.stick += -ax(3);                    // SAE: rechter Stick vor = Stiel ausfahren
    } else {
      i.stick += -ax(1);                    // ISO: linker Stick vor = Stiel ausfahren
      i.boom += ax(3);                      // ISO: rechter Stick vor = Ausleger senken, zurück = heben
    }
    i.bucket += -ax(2);                     // rechter Stick links = einrollen, rechts = auskippen
    view = view || btn(9) > 0.5;            // Start/Options: Ansicht wechseln
    vrBtn = vrBtn || btn(8) > 0.5;          // Select/Share: VR ein/aus
    recBtn = recBtn || btn(10) > 0.5 || btn(11) > 0.5; // Stick drücken: Blick ausrichten
    if (vr.on) {                            // in VR: Steuerkreuz hoch/runter = Sitz vor/zurück
      const up = btn(12) > 0.5, down = btn(13) > 0.5;
      if (up && !prevSeatUp) setSeat(vr.seatZ + 0.05);
      if (down && !prevSeatDown) setSeat(vr.seatZ - 0.05);
      prevSeatUp = up; prevSeatDown = down;
    } else {
      hudBtn = hudBtn || btn(12) > 0.5;     // Steuerkreuz hoch: Anzeigen ein/aus
      helpBtn = helpBtn || btn(13) > 0.5;   // Steuerkreuz runter: Hilfe ein/aus
    }
    sndBtn = sndBtn || btn(3) > 0.5;        // Y / Dreieck: Ton ein/aus
    const lensL = btn(14) > 0.5, lensR = btn(15) > 0.5;   // Steuerkreuz links/rechts: Linsenabstand (nur VR)
    if (vr.on && lensL && !prevLensL) setLens(vr.lensMM - 1);
    if (vr.on && lensR && !prevLensR) setLens(vr.lensMM + 1);
    prevLensL = lensL; prevLensR = lensR;
  } else {
    padInfo = null;
  }
  i.soundToggle = sndBtn && !prevSnd;
  prevSnd = sndBtn;
  i.hudToggle = hudBtn && !prevHud;
  prevHud = hudBtn;
  i.helpToggle = helpBtn && !prevHelp;
  prevHelp = helpBtn;
  i.view = view && !prevView;
  prevView = view;
  i.vrToggle = vrBtn && !prevVR;
  prevVR = vrBtn;
  i.recenter = recBtn && !prevRec;
  prevRec = recBtn;
  for (const k of ['tl', 'tr', 'swing', 'boom', 'stick', 'bucket']) i[k] = clamp(i[k], -1, 1);
  return i;
}

// ---------- Simulation ----------
function followGround(dt) {
  const h = heading;
  const fx = Math.sin(h), fz = Math.cos(h);
  const lx = Math.cos(h), lz = -Math.sin(h);
  const p = chassis.position;
  const hf = heightAt(p.x + fx * 2, p.z + fz * 2), hb = heightAt(p.x - fx * 2, p.z - fz * 2);
  const hl = heightAt(p.x + lx * 1.2, p.z + lz * 1.2), hr = heightAt(p.x - lx * 1.2, p.z - lz * 1.2);
  const k = Math.min(1, dt * 6);
  p.y += ((hf + hb + hl + hr) / 4 - p.y) * k;
  chassis.rotation.x += (-Math.atan2(hf - hb, 4) - chassis.rotation.x) * k;
  chassis.rotation.z += (Math.atan2(hl - hr, 2.4) - chassis.rotation.z) * k;
  chassis.rotation.y = heading;
}

let lastInput = null;
function update(dt, inp) {
  lastInput = inp;
  // Fahren mit zwei Ketten: gleich = geradeaus, gegenläufig = auf der Stelle drehen
  const vl = inp.tl * TRACK_SPEED, vr = inp.tr * TRACK_SPEED;
  const nh = heading + (vr - vl) * TURN_GAIN * dt;
  const v = ((vl + vr) / 2) * dt;
  const nx = clamp(chassis.position.x + Math.sin(nh) * v, 4, WORLD - 4);
  const nz = clamp(chassis.position.z + Math.cos(nh) * v, 4, WORLD - 4);
  if (!hitsTruck(nx, nz)) {
    chassis.position.x = nx;
    chassis.position.z = nz;
    heading = nh;
    trackMats[0].map.offset.x -= (vl * dt) / 0.44;
    trackMats[1].map.offset.x -= (vr * dt) / 0.44;
  }
  followGround(dt);
  levers[0].rotation.x = inp.tl * 0.35;
  levers[1].rotation.x = inp.tr * 0.35;
  joys[0].rotation.set(inp.stick * 0.3, 0, inp.swing * 0.3);     // linker Joystick
  joys[1].rotation.set(-inp.boom * 0.3, 0, -inp.bucket * 0.3);   // rechter Joystick

  // Arbeitsausrüstung; beim Graben bremst der Boden die Bewegung
  const r = digResistance;
  const b0 = boomElev, s0 = stickRel, k0 = bucketRel;
  swing -= inp.swing * RATE.swing * dt * (digging ? 0.4 : 1);
  upper.rotation.y = swing;
  boomElev = clamp(boomElev + inp.boom * RATE.boom * dt * r, LIMIT.boom[0], LIMIT.boom[1]);
  stickRel = clamp(stickRel - inp.stick * RATE.stick * dt * r, LIMIT.stick[0], LIMIT.stick[1]);
  bucketRel = clamp(bucketRel + inp.bucket * RATE.bucket * dt * r, LIMIT.bucket[0], LIMIT.bucket[1]);
  boomPivot.rotation.x = -boomElev;
  stickPivot.rotation.x = stickRel;
  bucketPivot.rotation.x = bucketRel;
  const sdt = Math.max(dt, 1e-3);
  const moved = [Math.abs(boomElev - b0) / (RATE.boom * sdt), Math.abs(stickRel - s0) / (RATE.stick * sdt), Math.abs(bucketRel - k0) / (RATE.bucket * sdt)];
  const cmd = [Math.abs(inp.boom), Math.abs(inp.stick), Math.abs(inp.bucket)];
  snd.flow = clamp((moved[0] + moved[1] + moved[2]) / 1.6 + Math.abs(inp.swing) * 0.4, 0, 1);
  snd.relief = cmd.some((c, i) => c > 0.3 && moved[i] < 0.02) || (digging && digResistance < 0.4);   // Anschlag oder Löffel voll im Boden
  snd.swing = inp.swing * (digging ? 0.4 : 1);
  snd.tl = inp.tl;
  snd.tr = inp.tr;

  scene.updateMatrixWorld(true);
  bucketPhysics(dt);
  checkTasks();
}

// ---------- Ansichten ----------
let viewMode = 'cab';
function setView(mode) {
  viewMode = mode;
  if (mode === 'cab') {
    camera.layers.disable(1);
    cabAnchor.add(camera);
    camera.position.set(0, 0, 0);
    camera.rotation.set(-0.45, Math.PI, 0);
  } else {
    scene.attach(camera);
    camera.layers.enable(1);
  }
}
function updateExternalCam() {
  if (viewMode === 'truck') {
    const t = truckGroup.position;
    camera.position.set(t.x - 9, 5, t.z + 7);
    camera.lookAt(t.x, 1.8, t.z);
    return;
  }
  const h = heading;
  const fx = Math.sin(h), fz = Math.cos(h);
  const rx = -Math.cos(h), rz = Math.sin(h);
  const p = chassis.position;
  camera.position.set(p.x + fx * 8 - rx * 7, p.y + 5.5, p.z + fz * 8 - rz * 7);
  camera.lookAt(p.x + fx * 2, p.y + 2, p.z + fz * 2);
}

// ---------- VR: Handy in der VR-Brille ----------
// Geteiltes Bild für beide Augen, Kopfbewegung über die Lagesensoren des Handys.
const vr = { on: false, sensor: false, devQ: new THREE.Quaternion(), offset: Math.PI, manYaw: 0, manPitch: 0, wakeLock: null, lensMM: 0, seatZ: 0 };
// Kamera-Tracking (WebXR mit ARCore): echte Kopfposition. Nur Android/Chrome, Kamera muss frei sein.
const xr = { supported: false, session: null, refSpace: null, rt: null, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), origin: new THREE.Vector3(), valid: false };
if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-ar').then(ok => {
    xr.supported = ok;
    document.body.classList.toggle('xr-ok', ok);
  }).catch(() => {});
}
// Linsenabstand der Brille (mm). Bildmitten werden auf die Linsenmitten geschoben,
// sonst lassen sich ferne Objekte schlecht zu einem Bild verschmelzen und wirken unscharf.
const EYE_SEP = 0.064;
const CSS_PX_PER_MM = 6.3;                    // typischer Wert für Handys (ca. 160 CSS-Pixel pro Zoll)
try { const v = parseFloat(localStorage.getItem('bauvr-lens')); if (v > 40 && v < 90) vr.lensMM = v; } catch (e) { /* egal */ }
if (!vr.lensMM) vr.lensMM = 64;
const eyes = [new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()];
for (const e of eyes) { e.matrixAutoUpdate = false; e.matrixWorldAutoUpdate = false; }
const _eyeOff = new THREE.Matrix4();
function updateEyes(w) {
  camera.updateMatrixWorld();
  const halfW = w / 2;
  const lensPx = vr.lensMM * CSS_PX_PER_MM;
  const shift = clamp(((halfW - lensPx / 2) - halfW / 2) / (halfW / 2), -0.6, 0.6);
  eyes.forEach((e, i) => {
    const side = i === 0 ? -1 : 1;           // links / rechts
    e.projectionMatrix.copy(camera.projectionMatrix);
    e.projectionMatrix.elements[8] = -side * shift;
    e.projectionMatrixInverse.copy(e.projectionMatrix).invert();
    e.matrixWorld.copy(camera.matrixWorld).multiply(_eyeOff.makeTranslation(side * EYE_SEP / 2, 0, 0));
    e.matrixWorldInverse.copy(e.matrixWorld).invert();
    e.layers.mask = camera.layers.mask;
  });
}
function setLens(mm) {
  vr.lensMM = clamp(Math.round(mm), 50, 80);
  try { localStorage.setItem('bauvr-lens', String(vr.lensMM)); } catch (e) { /* egal */ }
  showToast(`Linsenabstand ${vr.lensMM} mm`);
}
let toastTimer = 0;
function showToast(text) {
  const el = document.getElementById('vrToast');
  if (!el) return;
  el.querySelectorAll('span').forEach(sp => { sp.textContent = text; });
  el.style.display = 'flex';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, 1800);
}
const _euler = new THREE.Euler(), _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));   // Kamera schaut aus dem Bildschirm, nicht nach oben
const _zee = new THREE.Vector3(0, 0, 1), _yOff = new THREE.Quaternion(), _fwd = new THREE.Vector3();
let orient = { alpha: 0, beta: 90, gamma: 0 };
let recenterSoon = false;
const screenAngle = () => deg((screen.orientation && screen.orientation.angle) || window.orientation || 0);
addEventListener('deviceorientation', e => {
  if (e.alpha == null && e.beta == null) return;
  orient = { alpha: e.alpha || 0, beta: e.beta || 0, gamma: e.gamma || 0 };
  if (!vr.sensor) { vr.sensor = true; recenterSoon = true; }
});
function deviceQuat(out) {
  if (xr.session && xr.valid) return out.copy(xr.quat);
  if (vr.sensor) {
    _euler.set(deg(orient.beta), deg(orient.alpha), -deg(orient.gamma), 'YXZ');
    out.setFromEuler(_euler);
    out.multiply(_q1);
    out.multiply(_q0.setFromAxisAngle(_zee, -screenAngle()));
  } else {
    _euler.set(vr.manPitch, vr.manYaw, 0, 'YXZ');   // ohne Sensor: Blick per Ziehen mit Finger/Maus
    out.setFromEuler(_euler);
  }
  return out;
}
// Aktuelle Blickrichtung wird zu "geradeaus durch die Frontscheibe"
function recenter() {
  if (xr.session && xr.valid) xr.origin.copy(xr.pos);
  deviceQuat(vr.devQ);
  _fwd.set(0, 0, -1).applyQuaternion(vr.devQ);
  vr.offset = Math.PI - Math.atan2(-_fwd.x, -_fwd.z);
}
function headQuaternion(out) {
  deviceQuat(vr.devQ);
  return out.copy(_yOff.setFromAxisAngle(_Y, vr.offset)).multiply(vr.devQ);
}
// Kopfposition in der Kabine: Nackenmodell + Sitz + (optional) Kamera-Tracking, begrenzt auf den Innenraum
const NECK = new THREE.Vector3(0, -0.075, -0.08);          // Drehpunkt Nacken, hinter und unter den Augen
const EYE_FROM_NECK = new THREE.Vector3(0, 0.075, -0.08);  // in Kopfkoordinaten (Kamera schaut nach -Z)
const HEAD_BOX = { x: [-0.32, 0.32], y: [-0.45, 0.3], z: [-0.3, 0.6] };
const _hp = new THREE.Vector3(), _tp = new THREE.Vector3();
function headPosition(out, q) {
  out.copy(EYE_FROM_NECK).applyQuaternion(q).add(NECK);
  out.z += vr.seatZ;
  if (xr.session && xr.valid) {
    _tp.subVectors(xr.pos, xr.origin).applyAxisAngle(_Y, vr.offset);   // Bewegung in Kabinenrichtung drehen
    out.add(_tp);
  }
  out.x = clamp(out.x, HEAD_BOX.x[0], HEAD_BOX.x[1]);
  out.y = clamp(out.y, HEAD_BOX.y[0], HEAD_BOX.y[1]);
  out.z = clamp(out.z, HEAD_BOX.z[0], HEAD_BOX.z[1]);
  return out;
}
function setSeat(z) {
  vr.seatZ = clamp(Math.round(z * 20) / 20, -0.2, 0.35);
  showToast(`Sitz ${vr.seatZ >= 0 ? '+' : ''}${(vr.seatZ * 100).toFixed(0)} cm`);
}
async function startXR() {
  if (xr.session) { xr.session.end(); return; }
  if (!xr.supported) { showToast('Kopfposition per Kamera wird auf diesem Gerät nicht unterstützt'); return; }
  try {
    const gl = renderer.getContext();
    if (gl.makeXRCompatible) await gl.makeXRCompatible();
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['local'],
      optionalFeatures: ['dom-overlay'],
      domOverlay: { root: document.body },
    });
    const layer = new XRWebGLLayer(session, gl, { antialias: true });
    session.updateRenderState({ baseLayer: layer });
    xr.refSpace = await session.requestReferenceSpace('local');
    xr.rt = new THREE.WebGLRenderTarget(layer.framebufferWidth, layer.framebufferHeight);
    xr.session = session;
    xr.valid = false;
    document.body.classList.add('xr-on');
    if (!vr.on) await setVR(true);
    session.addEventListener('end', () => {
      xr.session = null; xr.valid = false;
      if (xr.rt) { xr.rt.dispose(); xr.rt = null; }
      document.body.classList.remove('xr-on');
      recenterSoon = true;
      showToast('Kopfposition per Kamera aus');
    });
    session.requestAnimationFrame(xrFrame);
    recenterSoon = true;
    showToast('Kopfposition per Kamera an – geradeaus schauen und ausrichten');
  } catch (e) {
    showToast('Kamera-Tracking konnte nicht starten');
    console.warn(e);
  }
}
function xrFrame(t, xrFrameData) {
  if (!xr.session) return;
  xr.session.requestAnimationFrame(xrFrame);
  const pose = xrFrameData.getViewerPose(xr.refSpace);
  if (pose) {
    const p = pose.transform.position, o = pose.transform.orientation;
    xr.pos.set(p.x, p.y, p.z);
    xr.quat.set(o.x, o.y, o.z, o.w);
    if (!xr.valid) { xr.valid = true; recenterSoon = true; }
  }
  renderer.setRenderTargetFramebuffer(xr.rt, xr.session.renderState.baseLayer.framebuffer);
  try { frameBody(t); } catch (err) { reportError(err); }
}
// Auflösung passt sich der Leistung an: ruckelt es, sinkt sie, läuft es flüssig, steigt sie
const quality = { pr: 1.25, acc: 0, n: 0 };
const maxPR = () => Math.min(window.devicePixelRatio || 1, vr.on ? 2.2 : 2);
function adaptQuality(frameDt) {
  quality.acc += frameDt; quality.n++;
  if (quality.acc < 2) return;
  const avg = quality.acc / quality.n;
  quality.acc = 0; quality.n = 0;
  let pr = quality.pr;
  if (avg > 1 / 26) pr -= 0.15;
  else if (avg < 1 / 50) pr += 0.15;
  pr = clamp(pr, 0.8, maxPR());
  if (Math.abs(pr - quality.pr) > 0.01) { quality.pr = pr; applySize(); }
}
function applySize() {
  const w = window.innerWidth, h = window.innerHeight;
  quality.pr = clamp(quality.pr, 0.8, maxPR());
  renderer.setPixelRatio(quality.pr);
  renderer.setSize(w, h);
  camera.aspect = vr.on ? (w / 2) / h : w / h;
  camera.fov = vr.on ? 85 : 68;
  camera.updateProjectionMatrix();
}
async function setVR(on) {
  vr.on = on;
  quality.pr = on ? 1.5 : 1.25;
  document.body.classList.toggle('vr', on);
  applySize();
  if (on) {
    if (viewMode !== 'cab') setView('cab');
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        await DeviceOrientationEvent.requestPermission();   // iPhone fragt nach Bewegungsdaten
      }
    } catch (e) { /* abgelehnt: Blick per Ziehen */ }
    try { if (!document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen(); } catch (e) {}
    try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (e) {}
    try { if (navigator.wakeLock) vr.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
    vr.manYaw = 0; vr.manPitch = 0;
    recenter();
  } else {
    try { if (vr.wakeLock) { await vr.wakeLock.release(); vr.wakeLock = null; } } catch (e) {}
    try { if (document.fullscreenElement) await document.exitFullscreen(); } catch (e) {}
    if (viewMode === 'cab') { camera.rotation.set(-0.45, Math.PI, 0); camera.position.set(0, 0, 0); }
    if (xr.session) xr.session.end();
  }
  applySize();
}
const _size = new THREE.Vector2();
function renderView() {
  renderer.shadowMap.needsUpdate = true;
  if (!vr.on) { renderer.render(scene, camera); return; }
  renderer.getSize(_size);
  updateEyes(_size.x);
  if (xr.session && xr.rt) {                    // Kamera-Tracking: in den XR-Framebuffer zeichnen
    const rt = xr.rt, w = rt.width, h = rt.height;
    renderer.setRenderTarget(rt);
    rt.scissorTest = true;
    rt.viewport.set(0, 0, w / 2, h); rt.scissor.set(0, 0, w / 2, h);
    renderer.setRenderTarget(rt);
    renderer.render(scene, eyes[0]);
    rt.viewport.set(w / 2, 0, w / 2, h); rt.scissor.set(w / 2, 0, w / 2, h);
    renderer.setRenderTarget(rt);
    renderer.render(scene, eyes[1]);
    rt.scissorTest = false;
    renderer.setRenderTarget(null);
    return;
  }
  const w = _size.x, h = _size.y;
  renderer.setScissorTest(true);
  renderer.setScissor(0, 0, w / 2, h);
  renderer.setViewport(0, 0, w / 2, h);
  renderer.render(scene, eyes[0]);              // berechnet auch den Schatten
  renderer.setScissor(w / 2, 0, w / 2, h);
  renderer.setViewport(w / 2, 0, w / 2, h);
  renderer.render(scene, eyes[1]);              // nutzt den Schatten mit
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, w, h);
}
// Ziehen = umschauen (ohne Sensor), Tippen = ausrichten (z. B. Taste an der Brille)
let drag = null;
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointermove', e => {
  if (!drag || !vr.on || vr.sensor) return;
  vr.manYaw -= (e.clientX - drag.x) * 0.005;
  vr.manPitch = clamp(vr.manPitch - (e.clientY - drag.y) * 0.005, -1.4, 1.4);
  drag.x = e.clientX; drag.y = e.clientY;
});
canvas.addEventListener('pointerup', e => {
  if (drag && vr.on && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 10 && performance.now() - drag.t < 350) recenter();
  drag = null;
});

// ---------- Anzeigen ein/aus (Einstellung bleibt gespeichert) ----------
const overlay = { hud: true, help: false, sound: true };
try {
  const saved = JSON.parse(localStorage.getItem('bauvr-overlay') || 'null');
  if (saved) Object.assign(overlay, saved);
} catch (e) { /* kein Speicher verfügbar */ }
function setOverlay(key, on) {
  overlay[key] = on;
  document.body.classList.toggle('nohud', !overlay.hud);
  document.body.classList.toggle('showhelp', overlay.help);
  document.getElementById('hudBtn').classList.toggle('off', !overlay.hud);
  document.getElementById('helpBtn').classList.toggle('off', !overlay.help);
  document.getElementById('soundBtn').classList.toggle('off', !overlay.sound);
  sound.setEnabled(overlay.sound);
  try { localStorage.setItem('bauvr-overlay', JSON.stringify(overlay)); } catch (e) { /* egal */ }
}
setOverlay('hud', overlay.hud);
document.getElementById('hudBtn').addEventListener('click', () => setOverlay('hud', !overlay.hud));
document.getElementById('helpBtn').addEventListener('click', () => setOverlay('help', !overlay.help));
document.getElementById('soundBtn').addEventListener('click', () => { sound.init(); setOverlay('sound', !overlay.sound); });

// ---------- Hauptschleife ----------
const perf = { frames: 0, sim: 0, relax: 0, mesh: 0, sound: 0, render: 0, rebuilds: 0, maxFrame: 0 };
window.__perf = () => { const r = { ...perf, active: active.size }; for (const k of Object.keys(perf)) perf[k] = 0; return r; };
const _lp = new THREE.Vector3(), _lf = new THREE.Vector3(), _lu = new THREE.Vector3(), _lq = new THREE.Quaternion();
let last = performance.now();
let meshCooldown = 0;
let hudCooldown = 0;

function frame(now) {
  requestAnimationFrame(frame);              // zuerst: ein Fehler unten hält die Schleife nicht mehr an
  if (xr.session) return;                    // Bilder kommen dann aus xrFrame()
  try {
    frameBody(now);
  } catch (err) {
    reportError(err);
  }
}
let errorShown = 0;
function reportError(err) {
  console.error(err);
  const el = document.getElementById('err');
  if (!el || performance.now() - errorShown < 3000) return;
  errorShown = performance.now();
  el.textContent = `Fehler (bitte melden): ${(err && err.message) || err}`;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 8000);
}
function frameBody(now) {
  const rawDt = (now - last) / 1000;
  const dt = clamp(rawDt, 0.001, 0.05);      // nie 0 oder negativ (gleiche Zeitstempel kommen vor)
  last = Math.max(last, now);
  if (rawDt < 1) adaptQuality(rawDt);

  const P0 = performance.now();
  const inp = readInput();
  if (inp.view) setView(viewMode === 'cab' ? 'excavator' : viewMode === 'excavator' ? 'truck' : 'cab');
  if (inp.vrToggle) setVR(!vr.on);
  if (inp.hudToggle) setOverlay('hud', !overlay.hud);
  if (inp.helpToggle) setOverlay('help', !overlay.help);
  if (inp.soundToggle) setOverlay('sound', !overlay.sound);
  if (inp.recenter || recenterSoon) { recenter(); recenterSoon = false; }
  update(dt, inp);
  updateCylinders();
  updateLoadVisual();
  updateTruck(dt);
  updateParticles(dt);
  const P1 = performance.now();
  relax(3000);
  const P2 = performance.now();
  beaconMat.emissiveIntensity = 0.3 + 0.7 * Math.max(0, Math.sin(now * 0.008));
  if (viewMode !== 'cab') updateExternalCam();
  else if (vr.on) {
    headQuaternion(camera.quaternion);
    headPosition(camera.position, camera.quaternion);
  }

  meshCooldown -= dt;
  let rebuilt = 0;
  if (terrainDirty && meshCooldown <= 0) {
    rebuildTerrain();
    rebuilt = 1;
    terrainDirty = false;
    meshCooldown = 0.08;
  }
  hudCooldown -= dt;
  if (hudCooldown <= 0) {
    updateHud();
    updateMonitor();
    hudCooldown = 0.2;
  }

  camera.getWorldPosition(_lp);
  camera.getWorldDirection(_lf);
  _lu.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(_lq));
  const P3 = performance.now();
  sound.update({ ...snd, truckLoadFrac: truckLoad / TRUCK.cap, truckPos: truckGroup.position, listener: { pos: _lp, fwd: _lf, up: _lu } }, dt);

  sun.position.set(chassis.position.x + 25, 45, chassis.position.z + 20);
  sun.target.position.copy(chassis.position);

  const P4 = performance.now();
  renderView();
  const P5 = performance.now();
  perf.frames++;
  perf.sim += P1 - P0; perf.relax += P2 - P1; perf.mesh += P3 - P2; perf.sound += P4 - P3; perf.render += P5 - P4;
  perf.rebuilds += rebuilt;
  perf.maxFrame = Math.max(perf.maxFrame, P5 - P0);
}

// ---------- Testhilfen ----------
window.__baggersimView = mode => setView(mode === true ? 'excavator' : mode === false ? 'cab' : mode);
window.__setPose = (b, s, k) => { boomElev = b; stickRel = s; bucketRel = k; };
window.__setSwing = v => { swing = v; };
window.__fill = v => { load.untergrund = v; };
window.__info = () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles, pr: renderer.getPixelRatio(), meshesBefore: drawCallsBefore });
window.__sound = () => sound.debug();
window.__vr = () => ({ on: vr.on, sensor: vr.sensor, offset: vr.offset, cam: camera.rotation.toArray().slice(0, 3), pos: camera.position.toArray(), seat: vr.seatZ, xr: xr.supported });
window.__baggersim = () => ({
  version: VERSION,
  heading, swing, boomElev, stickRel, bucketRel, mouthUp, digging, spilling,
  tip: [tipW.x, tipW.y, tipW.z],
  clearance: tipClearance,
  load: { ...load }, loadTotal: loadTotal(),
  removed: { ...removed }, dumped: { ...dumped },
  truckLoad, truckDelivered, truckState,
  money, taskIndex,
  chassis: [chassis.position.x, chassis.position.y, chassis.position.z],
  tipNdc: (() => { const v = tipW.clone(); v.project(camera); return [v.x, v.y, v.z]; })(),
});

// ---------- Start ----------
window.addEventListener('resize', applySize);
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && vr.on) applySize();
});

updateMonitor();
function startGame(withVR) {
  sound.init();
  sound.setEnabled(overlay.sound);
  document.getElementById('start').remove();
  updateHud();
  last = performance.now();
  requestAnimationFrame(frame);
  if (withVR) setVR(true);
}
document.getElementById('go').addEventListener('click', () => startGame(false));
document.getElementById('goVR').addEventListener('click', () => startGame(true));
document.getElementById('vrBtn').addEventListener('click', () => setVR(!vr.on));
document.getElementById('recBtn').addEventListener('click', () => recenter());
document.getElementById('xrBtn').addEventListener('click', () => startXR());
// Browser lassen Ton erst nach einer Berührung zu; jede Eingabe weckt ihn bei Bedarf wieder auf
for (const ev of ['pointerdown', 'keydown', 'touchend']) addEventListener(ev, () => { if (sound.ctx) sound.init(); });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
