import * as THREE from 'three';

// ---------- Konfiguration ----------
const N = 160;                 // Rasterzellen pro Seite
const CELL = 0.5;              // Meter pro Zelle
const WORLD = N * CELL;        // 80 m Kantenlänge
const CELL_AREA = CELL * CELL;
const BASE = -3.0;             // Sohle: Oberfläche = BASE + Summe aller Schichten
const MAX_LOAD = 1.2;          // m³ im Löffel
const DIG_RATE = 0.6;          // m³ pro Sekunde
const DUMP_RATE = 0.9;         // m³ pro Sekunde
const DIG_RADIUS = 0.9;        // m
const DUMP_RADIUS = 1.2;       // m
const LAYERS = ['asphalt', 'kies', 'mutterboden', 'untergrund']; // von oben nach unten
const LABEL = { asphalt: 'Asphalt', kies: 'Kies', mutterboden: 'Mutterboden', untergrund: 'Untergrund' };
const TINT = {
  asphalt: new THREE.Color(0x44474d),
  kies: new THREE.Color(0xcfc8b4),
  mutterboden: new THREE.Color(0x6b4e33),
  untergrund: new THREE.Color(0xa58d68),
};

// Steuerung: false = ISO (Europa, Standard), true = SAE (USA)
const SAE_PATTERN = false;

// Bagger-Geometrie und Grenzen (Meter / Radiant, vereinfacht nach einem Kettenbagger ~20 t)
const BOOM_LEN = 4.2;
const STICK_LEN = 2.6;
const LIMIT = {
  boom: [-0.9, 0.75],      // Ausleger: tief unter Gelände bis hochgezogen (positiv = hoch)
  stick: [0.09, 2.27],     // Stiel relativ zum Ausleger: gestreckt (~175°) bis eingeklappt (~50° Winkel)
  bucket: [-1.2, 2.2],     // Löffel: nach außen (Kippen) bis eingerollt
};
const RATE = { boom: 0.6, stick: 0.9, bucket: 1.2, swing: 0.6 };
const TRACK_SPEED = 2.0;   // m/s pro Raupe bei voller Auslenkung
const TRACK_TURN = 0.25;   // Drehrate beim Wenden auf der Stelle

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------- Renderer / Szene ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = makeSkyTexture();
scene.fog = new THREE.Fog(0xcfe3f2, 70, 260);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.05, 400);

scene.add(new THREE.HemisphereLight(0xdfefff, 0x6b5a45, 0.9));
const sun = new THREE.DirectionalLight(0xfff1d6, 1.6);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, near: 1, far: 160 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

// ---------- Texturen ----------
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

// Graustufen-Rauschen mit groben Klumpen und feiner Körnung (wird per Vertexfarbe eingefärbt)
function makeNoiseTexture(size, contrast) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  const G = 16;
  const coarse = new Float32Array(G * G);
  for (let i = 0; i < coarse.length; i++) coarse[i] = Math.random() - 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const blob = coarse[Math.floor(y / size * G) * G + Math.floor(x / size * G)];
      const v = 205 + blob * contrast * 0.6 + (Math.random() - 0.5) * contrast * 0.6;
      const o = (y * size + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = clamp(v, 0, 255);
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Wellblech für die Halle
function makeCorrugatedTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  for (let x = 0; x < 64; x++) {
    const lit = (x % 16) < 8;
    const grad = g.createLinearGradient(x, 0, x + 1, 0);
    grad.addColorStop(0, lit ? '#f1f2ee' : '#9aa1a8');
    grad.addColorStop(1, lit ? '#dfe2dd' : '#b6bcc2');
    g.fillStyle = grad;
    g.fillRect(x, 0, 1, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 2);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- Gelände: Schichtraster ----------
const thick = {};
for (const L of LAYERS) thick[L] = new Float32Array(N * N);
const surf = new Float32Array(N * N);

function refreshCell(k) {
  let s = BASE;
  for (const L of LAYERS) s += thick[L][k];
  surf[k] = s;
}

for (let z = 0; z < N; z++) {
  for (let x = 0; x < N; x++) {
    const k = z * N + x;
    thick.asphalt[k] = 0;
    thick.kies[k] = 0;
    thick.mutterboden[k] = 0.35 + 0.15 * Math.sin(x * 0.13) * Math.cos(z * 0.11);
    thick.untergrund[k] = 2.6;
    refreshCell(k);
  }
}

// Kieshaufen rechts hinten (Materialquelle für die Kies-Aufgabe)
for (let z = 0; z < N; z++) {
  for (let x = 0; x < N; x++) {
    const wx = x * CELL, wz = z * CELL;
    if (wx >= 52 && wx <= 70 && wz >= 48 && wz <= 66) {
      const k = z * N + x;
      thick.kies[k] = 0.8;
      refreshCell(k);
    }
  }
}

function topLayer(k) {
  for (const L of LAYERS) if (thick[L][k] > 0.01) return L;
  return 'untergrund';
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
      const wx = px * CELL, wz = pz * CELL;
      if ((wx - x) ** 2 + (wz - z) ** 2 <= r * r) out.push(pz * N + px);
    }
  }
  return out;
}

// Geländemesh: Vertex k = z*N + x, Position (x*CELL, surf, z*CELL)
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
    tUv[2 * k] = x * CELL * 0.25;
    tUv[2 * k + 1] = z * CELL * 0.25;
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

const groundTex = makeNoiseTexture(256, 70);
const groundMat = new THREE.MeshStandardMaterial({ map: groundTex, vertexColors: true, roughness: 1 });
const terrain = new THREE.Mesh(terrainGeo, groundMat);
terrain.receiveShadow = true;
scene.add(terrain);

let terrainDirty = true;
function rebuildTerrain() {
  const pos = terrainGeo.attributes.position.array;
  const col = terrainGeo.attributes.color.array;
  for (let k = 0; k < N * N; k++) {
    pos[3 * k + 1] = surf[k];
    const c = TINT[topLayer(k)];
    col[3 * k] = c.r; col[3 * k + 1] = c.g; col[3 * k + 2] = c.b;
  }
  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;
  terrainGeo.computeVertexNormals();
}
rebuildTerrain();

// Umgebung: grünes Umland, Halle, Bäume
const grass = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x6d8f4a, roughness: 1 })
);
grass.position.set(WORLD / 2, -0.8, WORLD / 2);
grass.receiveShadow = true;
scene.add(grass);

const hall = new THREE.Mesh(
  new THREE.BoxGeometry(18, 7, 11),
  new THREE.MeshStandardMaterial({ map: makeCorrugatedTexture(), roughness: 0.55, metalness: 0.2 })
);
hall.position.set(WORLD + 22, 2.7, WORLD / 2 + 4);
hall.castShadow = true;
hall.receiveShadow = true;
scene.add(hall);

const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 3, 6);
const crownGeo = new THREE.ConeGeometry(2.2, 5, 7);
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 1 });
const crownMat = new THREE.MeshStandardMaterial({ color: 0x2f5a2c, roughness: 1 });
for (let i = 0; i < 40; i++) {
  const a = Math.random() * Math.PI * 2;
  const r = 90 + Math.random() * 120;
  const tree = new THREE.Group();
  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  trunk.position.y = 1.5;
  const crown = new THREE.Mesh(crownGeo, crownMat);
  crown.position.y = 5.5;
  trunk.castShadow = crown.castShadow = true;
  tree.add(trunk, crown);
  tree.position.set(WORLD / 2 + Math.cos(a) * r, -0.8, WORLD / 2 + Math.sin(a) * r);
  scene.add(tree);
}

// ---------- Hilfsfunktion Boxen ----------
function addBox(parent, size, pos, mat, cast = false) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), mat);
  m.position.set(pos[0], pos[1], pos[2]);
  m.castShadow = cast;
  parent.add(m);
  return m;
}

// ---------- Kettenbagger ----------
// Koordinaten: Z = Fahrtrichtung, Y = oben, X = rechts. Ursprung Fahrwerk = Gelände.
const yellow = new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.5, metalness: 0.1 });
const dark = new THREE.MeshStandardMaterial({ color: 0x25282d, roughness: 0.9 });
const steel = new THREE.MeshStandardMaterial({ color: 0x8a9199, roughness: 0.4, metalness: 0.6 });
const hydraulic = new THREE.MeshStandardMaterial({ color: 0x1d1f23, roughness: 0.6, metalness: 0.4 });

// Fahrwerk: Raupen links und rechts, Unterwagen
const chassis = new THREE.Group();
addBox(chassis, [0.7, 0.7, 4.2], [-1.25, 0.35, 0], dark, true);   // linke Raupe
addBox(chassis, [0.7, 0.7, 4.2], [1.25, 0.35, 0], dark, true);    // rechte Raupe
addBox(chassis, [2.2, 0.5, 3.4], [0, 0.85, 0], dark, true);       // Unterwagen
const trackRollers = [];
for (const side of [-1.25, 1.25]) {
  for (let i = -1; i <= 1; i++) {
    addBox(chassis, [0.08, 0.08, 0.08], [side, 0.1, i * 1.2], steel);
  }
}

// Oberwagen (Drehkranz): schwenkt um die Hochachse
const upper = new THREE.Group();
upper.position.y = 1.1;
chassis.add(upper);
addBox(upper, [2.3, 0.8, 2.6], [0, 0.4, -0.8], yellow, true);      // Oberwagen-Rumpf, Heck bis Kabinenfront
addBox(upper, [1.9, 0.5, 1.2], [0.2, 1.05, -1.5], yellow, true);   // Motorhaube
addBox(upper, [2.3, 0.9, 0.9], [0, 0.5, -2.45], dark, true);       // Gegengewicht
addBox(upper, [1.5, 1.6, 1.5], [-0.6, 1.6, 0.45], yellow, true);   // Kabine (von innen unsichtbar)

// Ausleger-Kette: Ausleger -> Stiel -> Löffel. Gelenke sitzen rechts vorne am Oberwagen.
const boomPivot = new THREE.Group();          // Auslegerfuß (Gelenk am Oberwagen)
boomPivot.position.set(0.6, 0.5, 0.9);
upper.add(boomPivot);
addBox(boomPivot, [0.45, 0.45, BOOM_LEN], [0, 0, BOOM_LEN / 2], yellow, true);
addBox(boomPivot, [0.25, 0.25, 1.6], [0.35, 0.4, BOOM_LEN * 0.4], hydraulic, true); // Hydraulikzylinder (optisch)

const stickPivot = new THREE.Group();         // Stielgelenk am Auslegerende
stickPivot.position.set(0, 0, BOOM_LEN);
boomPivot.add(stickPivot);
addBox(stickPivot, [0.35, 0.35, STICK_LEN], [0, 0, STICK_LEN / 2], steel, true);

const bucketPivot = new THREE.Group();        // Löffelgelenk am Stielende
bucketPivot.position.set(0, 0, STICK_LEN);
stickPivot.add(bucketPivot);
addBox(bucketPivot, [0.9, 0.55, 0.8], [0, -0.2, 0.35], steel, true);
const tip = new THREE.Object3D();             // Schneidkante des Löffels
tip.position.set(0, -0.6, 0.85);
bucketPivot.add(tip);

// Kabinenansicht: Kamera sitzt im Führerhaus, Blick nach vorne-unten
const cabAnchor = new THREE.Group();
cabAnchor.position.set(-0.6, 1.6, 0.4);       // Augenhöhe des Fahrers im Oberwagen
upper.add(cabAnchor);
camera.rotation.order = 'YXZ';
camera.rotation.set(-0.45, Math.PI, 0);       // ~26° nach unten geneigt, Blick nach vorn
cabAnchor.add(camera);
// Nur zwei A-Säulen am Rand, damit die Sicht nach unten frei bleibt
addBox(camera, [0.12, 1.2, 0.12], [0.95, 0, -0.8], dark);
addBox(camera, [0.12, 1.2, 0.12], [-0.95, 0, -0.8], dark);

scene.add(chassis);

// ---------- Zustand ----------
const load = { asphalt: 0, kies: 0, mutterboden: 0, untergrund: 0 };
const removed = { asphalt: 0, kies: 0, mutterboden: 0, untergrund: 0 };
const dumped = { asphalt: 0, kies: 0, mutterboden: 0, untergrund: 0 };
const loadTotal = () => LAYERS.reduce((s, L) => s + load[L], 0);

let heading = 0;
let swing = 0;
let boomElev = 0.1;     // Ausleger über Horizont (rad, positiv = hoch)
let stickRel = 0.8;     // Stiel relativ zum Ausleger (rad, positiv = eingeklappt)
let bucketRel = 0.6;    // Löffel relativ zum Stiel (rad, positiv = eingerollt)
let tipClearance = 0;

chassis.position.set(WORLD / 2, 0, WORLD / 2 - 14);

// ---------- Aufgaben ----------
const tasks = [
  { name: 'Mutterboden abtragen', goal: 40, pay: 300, progress: () => removed.mutterboden },
  { name: 'Untergrund ausheben', goal: 60, pay: 600, progress: () => removed.untergrund },
  { name: 'Kies vom Haufen auf das Gelände bringen', goal: 20, pay: 900, progress: () => dumped.kies },
];
let taskIndex = 0;
let money = 0;

const moneyEl = document.getElementById('money');
const taskEl = document.getElementById('task');
const infoEl = document.getElementById('info');

function updateHud() {
  moneyEl.textContent = `Verdienst: ${money} €`;
  const t = tasks[taskIndex];
  taskEl.textContent = t
    ? `${t.name}: ${t.progress().toFixed(1)} / ${t.goal} m³`
    : 'Alle Aufgaben erledigt';
  const total = loadTotal();
  let dom = '';
  if (total > 0.01) {
    const L = LAYERS.reduce((a, b) => (load[a] >= load[b] ? a : b));
    dom = `(${LABEL[L]})`;
  }
  infoEl.textContent = `Löffel ${tipClearance.toFixed(2)} m über Gelände · Ladung ${total.toFixed(2)} / ${MAX_LOAD} m³ ${dom}`;
}

function checkTasks() {
  const t = tasks[taskIndex];
  if (!t) return;
  if (t.progress() >= t.goal) {
    money += t.pay;
    taskIndex++;
    updateHud();
  }
}

// ---------- Graben und Abladen ----------
function digAt(dt, x, z) {
  const cells = cellsInRadius(x, z, DIG_RADIUS);
  if (!cells.length) return;
  const volume = Math.min(DIG_RATE * dt, MAX_LOAD - loadTotal());
  if (volume <= 0) return;
  const perCellDepth = (volume / cells.length) / CELL_AREA;
  for (const k of cells) {
    let d = perCellDepth;
    for (const L of LAYERS) {
      if (d <= 0) break;
      const t = thick[L][k];
      if (t <= 0) continue;
      const take = Math.min(t, d);
      thick[L][k] -= take;
      load[L] += take * CELL_AREA;
      removed[L] += take * CELL_AREA;
      d -= take;
    }
    refreshCell(k);
  }
  terrainDirty = true;
}

function dumpAt(dt, x, z) {
  const total = loadTotal();
  if (total <= 0) return;
  const cells = cellsInRadius(x, z, DUMP_RADIUS);
  if (!cells.length) return;
  const frac = Math.min(1, (DUMP_RATE * dt) / total);
  for (const L of LAYERS) {
    const amount = load[L] * frac;
    if (amount <= 0) continue;
    load[L] -= amount;
    dumped[L] += amount;
    const perDepth = (amount / cells.length) / CELL_AREA;
    for (const k of cells) {
      thick[L][k] += perDepth;
      refreshCell(k);
    }
  }
  terrainDirty = true;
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

// Liefert Befehle als Werte zwischen -1 und 1:
// tl/tr = Raupe links/rechts vor (+) / zurück (-)
// swing = Oberwagen rechts (+)
// boom = Ausleger hoch (+)
// stick = Stiel ausfahren (+)
// bucket = Löffel einrollen (+), kippen/ausschütten (-)
function readInput() {
  const i = { tl: 0, tr: 0, swing: 0, boom: 0, stick: 0, bucket: 0, dig: false, dump: false };

  // Tastatur: Pfeile fahren, A/D Oberwagen, W/S Stiel, I/K Ausleger, J/L Löffel
  if (keys.has('arrowup')) { i.tl += 1; i.tr += 1; }
  if (keys.has('arrowdown')) { i.tl -= 1; i.tr -= 1; }
  if (keys.has('arrowleft')) { i.tl -= 1; i.tr += 1; }
  if (keys.has('arrowright')) { i.tl += 1; i.tr -= 1; }
  if (keys.has('a')) i.swing -= 1;
  if (keys.has('d')) i.swing += 1;
  if (keys.has('w')) i.stick += 1;
  if (keys.has('s')) i.stick -= 1;
  if (keys.has('k')) i.boom += 1;
  if (keys.has('i')) i.boom -= 1;
  if (keys.has('j')) i.bucket += 1;
  if (keys.has('l')) i.bucket -= 1;
  i.dig = keys.has(' ');
  i.dump = keys.has('b');

  // Gamepad
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const pad = pads && pads[0];
  if (pad) {
    const ax = n => deadzone(pad.axes[n] || 0);
    const btn = n => (pad.buttons[n] ? pad.buttons[n].value : 0);
    // Fahren: L2/R2 = Raupe vor, L1/R1 = Raupe zurück (Kipphebel-Prinzip)
    i.tl += btn(6) - btn(4);
    i.tr += btn(7) - btn(5);
    // Arm-Joysticks nach ISO (Standard in Europa)
    i.swing += ax(0);                                 // linker Stick links/rechts: Drehkranz
    const leftY = -ax(1);                             // linker Stick vor: Stiel ausfahren
    const rightY = ax(3);                             // rechter Stick zurück: Ausleger hoch
    const rightX = ax(2);                             // rechter Stick rechts: Löffel einrollen
    if (SAE_PATTERN) {
      i.boom += leftY;                                // SAE: links = Ausleger
      i.stick += rightY * -1;                         // SAE: rechts = Stiel
    } else {
      i.stick += leftY;
      i.boom += rightY;
    }
    i.bucket += rightX;
    i.dig = i.dig || btn(0) > 0.5;                    // A: graben
    i.dump = i.dump || btn(1) > 0.5;                  // B: abladen
  }

  i.tl = clamp(i.tl, -1, 1);
  i.tr = clamp(i.tr, -1, 1);
  i.swing = clamp(i.swing, -1, 1);
  i.boom = clamp(i.boom, -1, 1);
  i.stick = clamp(i.stick, -1, 1);
  i.bucket = clamp(i.bucket, -1, 1);
  return i;
}

// ---------- Simulation ----------
const tipW = new THREE.Vector3();

function update(dt, inp) {
  // Fahren: Raupen getrennt, gleiche Richtung = geradeaus, gegenläufig = auf der Stelle drehen
  const vl = inp.tl * TRACK_SPEED;
  const vr = inp.tr * TRACK_SPEED;
  heading += (vl - vr) * TRACK_TURN * dt;
  const v = ((vl + vr) / 2) * dt;
  chassis.position.x = clamp(chassis.position.x + Math.sin(heading) * v, 4, WORLD - 4);
  chassis.position.z = clamp(chassis.position.z + Math.cos(heading) * v, 4, WORLD - 4);
  chassis.position.y = heightAt(chassis.position.x, chassis.position.z);
  chassis.rotation.y = heading;

  // Drehkranz
  swing += inp.swing * RATE.swing * dt;
  upper.rotation.y = swing;

  // Ausleger, Stiel, Löffel mit Grenzen (kein Überknicken)
  boomElev = clamp(boomElev + inp.boom * RATE.boom * dt, LIMIT.boom[0], LIMIT.boom[1]);
  stickRel = clamp(stickRel - inp.stick * RATE.stick * dt, LIMIT.stick[0], LIMIT.stick[1]);
  bucketRel = clamp(bucketRel + inp.bucket * RATE.bucket * dt, LIMIT.bucket[0], LIMIT.bucket[1]);
  boomPivot.rotation.x = -boomElev;
  stickPivot.rotation.x = stickRel;
  bucketPivot.rotation.x = bucketRel;

  scene.updateMatrixWorld(true);
  tip.getWorldPosition(tipW);
  const gh = heightAt(tipW.x, tipW.z);
  tipClearance = tipW.y - gh;
  const inside = tipW.x > 0 && tipW.z > 0 && tipW.x < WORLD && tipW.z < WORLD;

  if (inp.dig && inside && tipClearance <= 0.25) digAt(dt, tipW.x, tipW.z);
  if (inp.dump && inside && loadTotal() > 0) dumpAt(dt, tipW.x, tipW.z);

  checkTasks();
}

// ---------- Hauptschleife ----------
let last = performance.now();
let meshCooldown = 0;
let hudCooldown = 0;

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  update(dt, readInput());

  meshCooldown -= dt;
  if (terrainDirty && meshCooldown <= 0) {
    rebuildTerrain();
    terrainDirty = false;
    meshCooldown = 0.08;
  }

  hudCooldown -= dt;
  if (hudCooldown <= 0) {
    updateHud();
    hudCooldown = 0.15;
  }

  sun.position.set(chassis.position.x + 25, 45, chassis.position.z + 20);
  sun.target.position.copy(chassis.position);

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// ---------- Start ----------
window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});

document.getElementById('go').addEventListener('click', () => {
  document.getElementById('start').remove();
  updateHud();
  last = performance.now();
  requestAnimationFrame(frame);
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
