import * as THREE from 'three';

// ---------- Konfiguration ----------
const GRID = 80;          // Zellen pro Seite
const CELL = 1.0;         // Meter pro Zelle
const SIZE = GRID * CELL;
const LAYER_COLORS = {
  mutterboden: 0x5a4632,
  untergrund: 0x8a7a64,
  kies: 0xb9b2a3,
  asphalt: 0x2b2d31,
};
const SOIL_TOP = 0.0;     // Ausgangshöhe Gelände

// ---------- Renderer / Szene ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc3e0);
scene.fog = new THREE.Fog(0x9fc3e0, 80, 220);

const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 400);

scene.add(new THREE.HemisphereLight(0xffffff, 0x665544, 1.0));
const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(40, 60, 20);
scene.add(sun);

// ---------- Gelände: Höhenraster mit Schichten ----------
// Jede Zelle hat eine Gesamthöhe und Schichtstärken (oben: Mutterboden).
// Vereinfachtes Modell: Schichten von oben nach unten.
const terrain = {
  // h[i] = Oberkante, layers[i] = {mutterboden, untergrund, kies, asphalt} in Metern
  height: new Float32Array(GRID * GRID),
  mutter: new Float32Array(GRID * GRID),
  untergrund: new Float32Array(GRID * GRID),
  kies: new Float32Array(GRID * GRID),
  asphalt: new Float32Array(GRID * GRID),
};
for (let i = 0; i < GRID * GRID; i++) {
  terrain.mutter[i] = 0.3;
  terrain.untergrund[i] = 2.0;
  terrain.height[i] = SOIL_TOP;
}

function idx(x, z) { return z * GRID + x; }

// Gesamthöhe einer Zelle aus den Schichten
function recomputeHeight(i) {
  const top = terrain.asphalt[i] + terrain.kies[i] + terrain.mutter[i] + terrain.untergrund[i];
  terrain.height[i] = top - 2.3 - 0.0 + SOIL_TOP;
}

// Geländemesh: Vertex (x, z) liegt bei Weltkoordinate (x * CELL, z * CELL)
const geo = new THREE.PlaneGeometry(SIZE, SIZE, GRID - 1, GRID - 1);
geo.rotateX(-Math.PI / 2);
geo.translate(SIZE / 2 - CELL / 2, 0, SIZE / 2 - CELL / 2);
// Vertex-Reihenfolge an das Raster anpassen (Index = z * GRID + x)
{
  const p = geo.attributes.position;
  for (let z = 0; z < GRID; z++) for (let x = 0; x < GRID; x++) {
    p.setXYZ(z * GRID + x, x * CELL, 0, z * CELL);
  }
  p.needsUpdate = true;
}
const colors = new Float32Array(geo.attributes.position.count * 3);
geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
const ground = new THREE.Mesh(geo, mat);
scene.add(ground);

function dominantLayer(i) {
  if (terrain.asphalt[i] > 0.02) return 'asphalt';
  if (terrain.kies[i] > 0.02) return 'kies';
  if (terrain.mutter[i] > 0.02) return 'mutterboden';
  return 'untergrund';
}

function rebuildMesh() {
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  const tmp = new THREE.Color();
  for (let z = 0; z < GRID; z++) {
    for (let x = 0; x < GRID; x++) {
      const vi = z * GRID + x;          // Vertex-Index (PlaneGeometry: Zeile = z)
      const ci = idx(x, z);
      pos.setY(vi, terrain.height[ci]);
      tmp.setHex(LAYER_COLORS[dominantLayer(ci)]);
      col.setXYZ(vi, tmp.r, tmp.g, tmp.b);
    }
  }
  pos.needsUpdate = true;
  col.needsUpdate = true;
  geo.computeVertexNormals();
}

// Ausgangslage: Gelände leicht wellig
for (let z = 0; z < GRID; z++) for (let x = 0; x < GRID; x++) {
  const i = idx(x, z);
  terrain.mutter[i] = 0.3 + 0.2 * Math.sin(x * 0.2) * Math.cos(z * 0.15);
  recomputeHeight(i);
}
rebuildMesh();

// ---------- Bagger (vereinfacht) ----------
const machine = new THREE.Group();
const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.0, 3.0), new THREE.MeshLambertMaterial({ color: 0xf2b705 }));
body.position.y = 1.0;
machine.add(body);
const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 1.4), new THREE.MeshLambertMaterial({ color: 0x333840 }));
cab.position.set(0, 2.0, -0.3);
machine.add(cab);
// Ausleger-Pivot
const pivot = new THREE.Group();
pivot.position.set(0, 1.6, 1.2);
machine.add(pivot);
const boom = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 3.2), new THREE.MeshLambertMaterial({ color: 0xe0a800 }));
boom.position.set(0, 0, 1.6);
pivot.add(boom);
const stick = new THREE.Group();
stick.position.set(0, 0, 3.2);
pivot.add(stick);
const stickMesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 2.4), new THREE.MeshLambertMaterial({ color: 0xe0a800 }));
stickMesh.position.set(0, 0, 1.2);
stick.add(stickMesh);
const bucket = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), new THREE.MeshLambertMaterial({ color: 0x555a60 }));
bucket.position.set(0, -0.2, 2.5);
stick.add(bucket);
scene.add(machine);

const state = {
  x: SIZE / 2, z: SIZE / 2 - 10, heading: 0,
  boomAngle: -0.4,  // Ausleger hoch/runter
  stickAngle: 0.6,  // Löffel-/Stiel
  swing: 0,         // Oberwagen-Drehung
  load: 0,          // Volumen auf der Schaufel (m³)
  money: 0,
};

// Schaufel-Spitze in Weltkoordinaten (grob)
const tipWorld = new THREE.Vector3();
function updateArm() {
  pivot.rotation.x = state.boomAngle;
  stick.rotation.x = state.stickAngle;
  machine.position.set(state.x, 0, state.z);
  machine.rotation.y = state.heading;
  // Oberwagen-Drehung nur auf den Ausleger angewendet
  pivot.rotation.y = state.swing;
  machine.updateMatrixWorld(true);
  bucket.getWorldPosition(tipWorld);
}

// Welt- -> Rasterkoordinate
function worldToCell(v) {
  return { x: Math.round(v.x / CELL), z: Math.round(v.z / CELL) };
}

// ---------- Aufgaben ----------
const tasks = [
  { name: 'Mutterboden abtragen', target: 'mutterboden', amount: 60, pay: 300 },
  { name: 'Planum herstellen', target: 'untergrund', amount: 0, pay: 0 },
];
let taskIndex = 0;
const taskEl = document.getElementById('task');
const moneyEl = document.getElementById('money');
function refreshHud() {
  moneyEl.textContent = `Verdienst: ${state.money} €`;
  const t = tasks[taskIndex];
  taskEl.textContent = t ? `Aufgabe: ${t.name}` : 'Alle Aufgaben erledigt';
}
let removedSoil = 0;
function checkTask(amountRemoved) {
  const t = tasks[taskIndex];
  if (!t) return;
  if (t.target === 'mutterboden') {
    removedSoil += amountRemoved;
    if (removedSoil >= t.amount) {
      state.money += t.pay;
      taskIndex++;
    }
  }
  refreshHud();
}

// ---------- Baggerlogik: Graben und Abladen ----------
// Der Löffel befindet sich ungefähr an der Stelle "bucket" in Weltkoordinaten.
// Grabvolumen: alle Zellen im Umkreis, die unter dem Löffel liegen, werden abgesenkt.
const DIG_RADIUS = 1.0;
const MAX_LOAD = 1.5;

function digAt() {
  if (state.load >= MAX_LOAD) return;
  const { x: cx, z: cz } = worldToCell(tipWorld);
  let removed = 0;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const x = cx + dx, z = cz + dz;
    if (x < 0 || z < 0 || x >= GRID || z >= GRID) continue;
    const i = idx(x, z);
    // von oben nach unten abtragen: erst Asphalt, Kies, Mutterboden, dann Untergrund
    const step = 0.05;
    for (const layer of ['asphalt', 'kies', 'mutter', 'untergrund']) {
      if (terrain[layer][i] > 0) {
        const d = Math.min(step, terrain[layer][i]);
        terrain[layer][i] -= d;
        removed += d;
        break;
      }
    }
    recomputeHeight(i);
  }
  state.load = Math.min(MAX_LOAD, state.load + removed);
  if (removed > 0) checkTask(removed);
}

function dumpAt() {
  if (state.load <= 0) return;
  const { x: cx, z: cz } = worldToCell(tipWorld);
  if (cx < 0 || cz < 0 || cx >= GRID || cz >= GRID) return;
  const i = idx(cx, cz);
  const amount = Math.min(0.1, state.load);
  terrain.untergrund[i] += amount;
  state.load -= amount;
  recomputeHeight(i);
}

// ---------- Eingabe: Gamepad + Tastatur ----------
const keys = new Set();
addEventListener('keydown', e => keys.add(e.key.toLowerCase()));
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));

let prevA = false;
function readInput() {
  const i = { drive: 0, turn: 0, boom: 0, stick: 0, swing: 0, dig: false };
  if (keys.has('arrowup')) i.drive += 1;
  if (keys.has('arrowdown')) i.drive -= 1;
  if (keys.has('arrowleft')) i.turn += 1;
  if (keys.has('arrowright')) i.turn -= 1;
  if (keys.has('w')) i.boom += 1;
  if (keys.has('s')) i.boom -= 1;
  if (keys.has('a')) i.stick -= 1;
  if (keys.has('d')) i.stick += 1;
  if (keys.has('q')) i.swing += 1;
  if (keys.has('e')) i.swing -= 1;
  let action = keys.has(' ');

  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const pad = pads && pads[0];
  if (pad) {
    const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v);
    i.drive += -dz(pad.axes[1]);
    i.turn += -dz(pad.axes[0]);
    i.boom += -dz(pad.axes[3]);
    i.stick += dz(pad.axes[2]);
    const a = pad.buttons[0] && pad.buttons[0].pressed;
    action = action || a;
    if (pad.buttons[1] && pad.buttons[1].pressed) i.swing += 1;
    if (pad.buttons[2] && pad.buttons[2].pressed) i.swing -= 1;
  }
  i.dig = action && !prevA;   // Flanke: einmal pro Druck
  prevA = action;
  return i;
}

// ---------- Hauptschleife ----------
let last = performance.now();

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const inp = readInput();

  state.heading += inp.turn * 1.2 * dt;
  const speed = 3.0 * inp.drive;
  state.x += Math.sin(state.heading) * speed * dt;
  state.z += Math.cos(state.heading) * speed * dt;
  state.x = Math.min(SIZE - 3, Math.max(3, state.x));
  state.z = Math.min(SIZE - 3, Math.max(3, state.z));

  state.boomAngle = Math.min(0.2, Math.max(-1.2, state.boomAngle + inp.boom * 0.8 * dt));
  state.stickAngle = Math.min(0.2, Math.max(-2.2, state.stickAngle + inp.stick * 1.0 * dt));
  state.swing += inp.swing * 0.8 * dt;

  updateArm();

  if (inp.dig) {
    // Voll beladen -> Abladen, sonst graben
    if (state.load >= MAX_LOAD) dumpAt(); else digAt();
    rebuildMesh();
    refreshHud();
  }

  const camDist = 9, camH = 5;
  const bx = state.x - Math.sin(state.heading) * camDist;
  const bz = state.z - Math.cos(state.heading) * camDist;
  camera.position.set(bx, camH, bz);
  camera.lookAt(state.x, 1.5, state.z);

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
  refreshHud();
  updateArm();
  requestAnimationFrame(frame);
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
