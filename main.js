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

// Bagger-Maße (Meter, Radiant) – angelehnt an einen Kettenbagger ~20 t
const BOOM_LEN = 4.2;
const STICK_LEN = 2.6;
const LIMIT = {
  boom: [-0.9, 0.75],      // Ausleger: tief unter Gelände bis hochgezogen (positiv = hoch)
  stick: [0.09, 2.27],     // Stiel relativ zum Ausleger: gestreckt (~175°) bis eingeklappt (~50° Winkel)
  bucket: [-1.2, 2.2],     // Löffel: ausgekippt bis eingerollt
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

// Kachelbares Wertrauschen (Periode P in Gitterzellen)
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

// Erde/Boden: Grobe Klumpen, feine Körnung, eingestreute Steine. Graustufen, Farbe kommt aus den Vertexfarben.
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
      const u = x / size * 4, v = y / size * 4;          // 4 Gitterzellen pro Kachel
      const big = fbmP(u, v, 4, 4);                      // Klumpen
      const fine = noiseP(x / size * 64, y / size * 64, 64); // Körnung
      let val = 0.5 + 0.45 * (big - 0.5) + 0.25 * (fine - 0.5);
      const h = hash2(x * 0.37 + 11, y * 0.71 + 3);
      if (h > 0.985) val += 0.22;                        // helle Steine
      else if (h < 0.02) val -= 0.18;                    // dunkle Krümel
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

// Raupenglieder: Querstege, die beim Fahren mitlaufen
function makeTrackTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#2a2d32';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#5a5f66';
  g.fillRect(0, 0, 8, 64);
  g.fillStyle = '#3c4046';
  g.fillRect(8, 0, 2, 64);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(8, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- Gelände: Schichtraster ----------
const thick = {};
for (const L of LAYERS) thick[L] = new Float32Array(N * N);
const surf = new Float32Array(N * N);
const shade = new Float32Array(N * N);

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
    shade[k] = 0.92 + 0.16 * hash2(x * 1.3, z * 2.1);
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
    tUv[2 * k] = x * CELL * 0.5;       // Textur wiederholt sich alle 2 m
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

const earth = makeEarthTexture(512);
const groundMat = new THREE.MeshStandardMaterial({
  map: earth.map,
  bumpMap: earth.bump,
  bumpScale: 1.5,
  vertexColors: true,
  roughness: 0.95,
});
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
    const s = shade[k];
    col[3 * k] = c.r * s; col[3 * k + 1] = c.g * s; col[3 * k + 2] = c.b * s;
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

// ---------- Hilfsfunktionen für Bauteile ----------
function addBox(parent, size, pos, mat, cast = false) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), mat);
  m.position.set(pos[0], pos[1], pos[2]);
  m.castShadow = cast;
  parent.add(m);
  return m;
}
function addCyl(parent, radius, length, pos, mat, axis = 'y', cast = true) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 14), mat);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(pos[0], pos[1], pos[2]);
  m.castShadow = cast;
  parent.add(m);
  return m;
}
// Schlauch entlang einer Kurve (Koordinaten im Eltern-Objekt)
function addHose(parent, points, radius = 0.035, mat) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])));
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, radius, 8, false), mat);
  m.castShadow = true;
  parent.add(m);
  return m;
}

// ---------- Materialien ----------
const yellow = new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.45, metalness: 0.1 });
const dark = new THREE.MeshStandardMaterial({ color: 0x25282d, roughness: 0.9 });
const rubber = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.95 });
const steel = new THREE.MeshStandardMaterial({ color: 0x8a9199, roughness: 0.35, metalness: 0.7 });
const chrome = new THREE.MeshStandardMaterial({ color: 0xd5dae0, roughness: 0.2, metalness: 0.9 });
const hoseMat = new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.7 });
const cylMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.4, metalness: 0.6 });
const glass = new THREE.MeshStandardMaterial({ color: 0x1f2c3a, roughness: 0.1, metalness: 0.8 });
const lamp = new THREE.MeshStandardMaterial({ color: 0xfff4d0, emissive: 0xffe9a8, emissiveIntensity: 0.6 });
const trackMats = [
  new THREE.MeshStandardMaterial({ map: makeTrackTexture(), roughness: 0.9 }), // linke Raupe (+x)
  new THREE.MeshStandardMaterial({ map: makeTrackTexture(), roughness: 0.9 }), // rechte Raupe (-x)
];

// ---------- Kettenbagger ----------
// Koordinaten: +Z = Fahrtrichtung, +Y = oben, +X = Maschinen-LINKS (blickt man in Fahrtrichtung).
// Fahrerplatz links (+X), Ausleger rechts (-X), wie bei den meisten Kettenbaggern.
const CAB_X = 0.55;
const BOOM_X = -0.3;

// Fahrwerk
const chassis = new THREE.Group();
addBox(chassis, [0.7, 0.7, 4.2], [1.25, 0.35, 0], trackMats[0], true);   // linke Raupe
addBox(chassis, [0.7, 0.7, 4.2], [-1.25, 0.35, 0], trackMats[1], true);  // rechte Raupe
addBox(chassis, [2.2, 0.5, 3.4], [0, 0.85, 0], dark, true);              // Unterwagen
for (const sx of [-1.25, 1.25]) {
  addCyl(chassis, 0.32, 0.72, [sx, 0.35, 2.0], dark, 'x');              // Antriebsrad (vorne)
  addCyl(chassis, 0.3, 0.72, [sx, 0.35, -2.0], dark, 'x');              // Leitrad (hinten)
  for (let i = -1; i <= 1; i++) addCyl(chassis, 0.12, 0.72, [sx, 0.1, i * 1.1], rubber, 'x'); // Laufrollen
}

// Oberwagen (Drehkranz)
const upper = new THREE.Group();
upper.position.y = 1.1;
chassis.add(upper);
addBox(upper, [2.3, 0.8, 2.6], [0, 0.4, -0.8], yellow, true);            // Oberwagen-Rumpf
addBox(upper, [1.45, 0.06, 0.9], [0.55, 0.85, 0.3], dark, true);         // Kabinenboden (Plattform)
addBox(upper, [1.9, 0.5, 1.2], [-0.2, 1.05, -1.5], yellow, true);        // Motorhaube
for (let i = 0; i < 5; i++) addBox(upper, [1.5, 0.03, 0.08], [-0.2, 1.32, -1.75 + i * 0.18], dark); // Lüftungsgitter
addBox(upper, [2.3, 0.9, 0.9], [0, 0.5, -2.45], dark, true);             // Gegengewicht
for (let i = 0; i < 4; i++) addBox(upper, [2.0, 0.04, 0.04], [0, 0.35 + i * 0.18, -2.92], dark); // Gitter am Gegengewicht
addBox(upper, [1.0, 0.5, 1.4], [1.15, 0.4, -0.3], dark, true);           // Kraftstofftank
addCyl(upper, 0.07, 1.4, [0.95, 1.75, -1.3], chrome);                    // Auspuff
addBox(upper, [0.1, 0.12, 0.1], [0.95, 2.45, -1.3], dark);               // Auspuffkappe

// Kabine: Rahmen und Scheiben, innen ist sie für die Kamera unsichtbar
addBox(upper, [1.5, 1.6, 1.5], [CAB_X, 1.6, 0.45], yellow, true);
const frontGlass = addBox(upper, [1.25, 1.1, 0.03], [CAB_X, 1.75, 1.22], glass); // Frontscheibe
const sideGlass = addBox(upper, [0.03, 1.1, 1.2], [CAB_X + 0.76, 1.75, 0.45], glass); // Seitenscheibe
frontGlass.layers.set(1);   // nur in der Außenansicht sichtbar, aus der Kabine sind die Scheiben unsichtbar
sideGlass.layers.set(1);
addBox(upper, [1.5, 0.12, 0.12], [CAB_X, 2.42, 1.2], dark);               // Dachrahmen vorne
addBox(upper, [0.16, 0.06, 0.03], [CAB_X - 0.5, 1.02, 1.22], lamp).layers.set(1);  // Scheinwerfer (nur außen sichtbar)
addBox(upper, [0.16, 0.06, 0.03], [CAB_X + 0.5, 1.02, 1.22], lamp).layers.set(1);

// Ausleger-Kette: Auslegerfuß -> Ausleger -> Stielgelenk -> Stiel -> Löffelgelenk -> Löffel
const boomPivot = new THREE.Group();
boomPivot.position.set(BOOM_X, 0.5, 0.9);
upper.add(boomPivot);
addBox(boomPivot, [0.4, 0.42, BOOM_LEN], [0, 0, BOOM_LEN / 2], yellow, true);          // Auslegerrohr
addBox(boomPivot, [0.06, 0.5, BOOM_LEN * 0.9], [0.22, 0, BOOM_LEN * 0.45], dark, true); // Seitenlaschen
addBox(boomPivot, [0.06, 0.5, BOOM_LEN * 0.9], [-0.22, 0, BOOM_LEN * 0.45], dark, true);
addHose(boomPivot, [[-0.26, -0.2, 0.1], [-0.27, -0.27, 1.6], [-0.27, -0.3, 3.2], [-0.25, -0.24, 4.0]], 0.03, hoseMat);
addHose(boomPivot, [[0.26, -0.2, 0.1], [0.27, -0.27, 1.6], [0.27, -0.3, 3.2], [0.25, -0.24, 4.0]], 0.03, hoseMat);

const stickPivot = new THREE.Group();                 // Stielgelenk am Auslegerende
stickPivot.position.set(0, 0, BOOM_LEN);
boomPivot.add(stickPivot);
addCyl(stickPivot, 0.14, 0.2, [0, 0, 0], steel, 'z');                       // Gelenkbolzen
addBox(stickPivot, [0.3, 0.36, STICK_LEN], [0, 0, STICK_LEN / 2], steel, true); // Stiel
addBox(stickPivot, [0.05, 0.42, STICK_LEN * 0.9], [0.18, 0, STICK_LEN * 0.45], dark, true);
addBox(stickPivot, [0.05, 0.42, STICK_LEN * 0.9], [-0.18, 0, STICK_LEN * 0.45], dark, true);
addHose(stickPivot, [[-0.2, -0.2, 0.2], [-0.2, -0.27, 1.3], [-0.2, -0.22, 2.4]], 0.03, hoseMat);

const bucketPivot = new THREE.Group();               // Löffelgelenk am Stielende
bucketPivot.position.set(0, 0, STICK_LEN);
stickPivot.add(bucketPivot);
addCyl(bucketPivot, 0.12, 0.7, [0, 0, 0], steel, 'x');
// Löffel: Schale mit Boden, Seitenwänden und Schneide vorne unten. Die Öffnung zeigt
// vom Boden weg nach oben-hinten zum Stiel. Keine Rückwand am Stielgelenk.
const bucketFloor = addBox(bucketPivot, [0.9, 0.06, 1.0], [0, -0.5, 0.5], steel, true);
bucketFloor.rotation.x = -0.12;
const bucketSideL = addBox(bucketPivot, [0.06, 0.62, 1.05], [0.45, -0.2, 0.5], steel, true);
bucketSideL.rotation.x = -0.25;
const bucketSideR = addBox(bucketPivot, [0.06, 0.62, 1.05], [-0.45, -0.2, 0.5], steel, true);
bucketSideR.rotation.x = -0.25;
addBox(bucketPivot, [0.9, 0.14, 0.08], [0, -0.56, 1.03], steel, true);     // Schneidleiste
for (let i = -2; i <= 2; i++) addBox(bucketPivot, [0.1, 0.12, 0.1], [i * 0.19, -0.66, 1.08], dark, true); // Zähne
const tip = new THREE.Object3D();                    // Schneidkante (Mitte der Zahnreihe)
tip.position.set(0, -0.66, 1.1);
bucketPivot.add(tip);
// Erdladung im Löffel (Größe folgt der Ladung)
const loadMat = new THREE.MeshStandardMaterial({ color: 0x6b4e33, roughness: 1 });
const loadMesh = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1, 0.95), loadMat);
loadMesh.position.set(0, -0.44, 0.5);
loadMesh.visible = false;
bucketPivot.add(loadMesh);

// Hydraulikzylinder: Anker an Oberwagen und Gelenken, Länge wird pro Frame nachgeführt
const upperAnchor = new THREE.Object3D(); upperAnchor.position.set(-0.7, 0.9, 0.25); upper.add(upperAnchor);
const boomAnchor = new THREE.Object3D(); boomAnchor.position.set(0, -0.35, 1.5); boomPivot.add(boomAnchor);
const boomAnchor2 = new THREE.Object3D(); boomAnchor2.position.set(0, 0.4, 3.0); boomPivot.add(boomAnchor2);
const stickAnchor = new THREE.Object3D(); stickAnchor.position.set(0, 0.35, 1.3); stickPivot.add(stickAnchor);
const stickAnchor2 = new THREE.Object3D(); stickAnchor2.position.set(0, 0.35, 2.2); stickPivot.add(stickAnchor2);
const bucketAnchor = new THREE.Object3D(); bucketAnchor.position.set(0, 0.3, -0.15); bucketPivot.add(bucketAnchor);

// Hydraulikzylinder werden in Weltkoordinaten aufgebaut
const cylinders = [];
function addCylinder(a, b, r = 0.085) {
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 12), cylMat);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, 1, 10), chrome);
  barrel.castShadow = rod.castShadow = true;
  scene.add(barrel, rod);
  cylinders.push({ a, b, barrel, rod });
}
addCylinder(upperAnchor, boomAnchor, 0.1);     // Auslegerzylinder
addCylinder(boomAnchor2, stickAnchor, 0.08);   // Stielzylinder
addCylinder(stickAnchor2, bucketAnchor, 0.075); // Löffelzylinder

const _Y = new THREE.Vector3(0, 1, 0);
function placeSegment(mesh, p0, p1) {
  const d = new THREE.Vector3().subVectors(p1, p0);
  const len = d.length();
  mesh.position.copy(p0).addScaledVector(d, 0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_Y, d.normalize());
}
function updateCylinders() {
  const pa = new THREE.Vector3(), pb = new THREE.Vector3();
  for (const c of cylinders) {
    c.a.getWorldPosition(pa);
    c.b.getWorldPosition(pb);
    const pm = new THREE.Vector3().lerpVectors(pa, pb, 0.6);
    placeSegment(c.barrel, pa, pm);
    placeSegment(c.rod, pm, pb);
  }
}

// Details am Oberwagen: Rundumleuchte, Außenspiegel, Geländer, Tritte
const beaconMat = new THREE.MeshStandardMaterial({ color: 0xff7a00, emissive: 0xff5500, emissiveIntensity: 0.5 });
addCyl(upper, 0.12, 0.12, [CAB_X, 2.5, 0.2], beaconMat);
addBox(upper, [0.06, 0.3, 0.2], [CAB_X + 0.8, 1.7, 0.7], dark);          // Außenspiegel
for (const x of [-1.1, 1.1]) for (const z of [-1.2, 0.3]) addCyl(upper, 0.015, 0.35, [x, 1.1, z], steel); // Geländerpfosten
addBox(upper, [0.4, 0.06, 0.5], [1.2, 0.1, 0.2], dark, true);            // Tritt am Oberwagen
// Hydraulikschläuche vom Oberwagen zum Auslegerfuß
addHose(upper, [[-0.4, 0.75, -0.4], [-0.65, 0.85, -0.05], [-0.7, 0.95, 0.25], [-0.6, 0.9, 0.55], [-0.32, 0.55, 0.8]], 0.03, hoseMat);
addHose(upper, [[-0.2, 0.75, -0.4], [-0.5, 0.8, -0.1], [-0.55, 0.8, 0.2]], 0.025, hoseMat);

// Kabinenansicht: Kamera sitzt auf dem Fahrerplatz (links), Blick nach vorne-unten
const cabAnchor = new THREE.Group();
cabAnchor.position.set(CAB_X, 1.6, 0.4);
upper.add(cabAnchor);
camera.rotation.order = 'YXZ';
camera.rotation.set(-0.45, Math.PI, 0);       // ~26° nach unten, Blick nach vorne
cabAnchor.add(camera);
// Nur die A-Säulen am Rand, damit der Blick nach unten frei bleibt
addBox(camera, [0.12, 1.2, 0.12], [0.95, 0, -0.8], dark);
addBox(camera, [0.12, 1.2, 0.12], [-0.95, 0, -0.8], dark);

scene.add(chassis);

// ---------- LKW zum Beladen (steht rechts neben dem Bagger) ----------
const TRUCK = { x: 33, z: 26, halfW: 1.1, halfL: 2.8, bedTop: 1.05, cap: 12 };
const BED_Z = TRUCK.z - 0.4;
let truckLoad = 0;
let truckDelivered = 0;
const truckGroup = new THREE.Group();
truckGroup.position.set(TRUCK.x, 0, TRUCK.z);
scene.add(truckGroup);
const truckPaint = new THREE.MeshStandardMaterial({ color: 0x2f6f9a, roughness: 0.45, metalness: 0.2 });
addBox(truckGroup, [2.2, 0.5, 6.8], [0, 0.75, 0], dark, true);             // Fahrgestell
for (const sx of [-1.1, 1.1]) for (const z of [-2.2, 0, 2.2]) addCyl(truckGroup, 0.5, 0.35, [sx, 0.5, z], rubber, 'x');
addBox(truckGroup, [2.2, 1.6, 1.8], [0, 1.7, 2.6], truckPaint, true);      // Fahrerhaus
addBox(truckGroup, [1.9, 0.7, 0.04], [0, 2.0, 3.52], glass);
addBox(truckGroup, [2.4, 0.08, 6.0], [0, 1.0, -0.4], dark, true);          // Mulde: Boden
addBox(truckGroup, [0.1, 0.9, 6.0], [1.2, 1.5, -0.4], truckPaint, true);   // Mulde: Seitenwände
addBox(truckGroup, [0.1, 0.9, 6.0], [-1.2, 1.5, -0.4], truckPaint, true);
addBox(truckGroup, [2.4, 0.9, 0.1], [0, 1.5, -3.4], truckPaint, true);     // Mulde: Heckklappe
const truckFill = addBox(truckGroup, [2.3, 1, 5.8], [0, 1.05, -0.4], loadMat);
truckFill.visible = false;

function inTruckBed(x, z) {
  return Math.abs(x - TRUCK.x) <= TRUCK.halfW && Math.abs(z - BED_Z) <= TRUCK.halfL;
}

function updateTruckVisual() {
  if (truckLoad <= 0.01) { truckFill.visible = false; return; }
  truckFill.visible = true;
  const h = clamp(truckLoad / TRUCK.cap, 0.03, 1) * 0.7;
  truckFill.scale.y = h;
  truckFill.position.y = TRUCK.bedTop + h / 2;
}

// ---------- Zustand ----------
const load = { asphalt: 0, kies: 0, mutterboden: 0, untergrund: 0 };
const removed = { asphalt: 0, kies: 0, mutterboden: 0, untergrund: 0 };
const dumped = { asphalt: 0, kies: 0, mutterboden: 0, untergrund: 0 };
const loadTotal = () => LAYERS.reduce((s, L) => s + load[L], 0);

let heading = 0;
let swing = 0;
let boomElev = 0.1;     // Ausleger über Horizont (rad, positiv = hoch)
let stickRel = 0.5;     // Stiel relativ zum Ausleger (rad, positiv = eingeklappt)
let bucketRel = 0.3;    // Löffel relativ zum Stiel (rad, positiv = eingerollt)
let tipClearance = 0;

chassis.position.set(WORLD / 2, 0, WORLD / 2 - 14);

// ---------- Aufgaben ----------
const tasks = [
  { name: 'Mutterboden abtragen', goal: 40, pay: 300, progress: () => removed.mutterboden },
  { name: 'Aushub in den LKW laden (12 m³)', goal: 12, pay: 500, progress: () => truckDelivered },
  { name: 'Untergrund ausheben', goal: 60, pay: 600, progress: () => removed.untergrund },
  { name: 'Kies vom Haufen auf das Gelände bringen', goal: 20, pay: 900, progress: () => dumped.kies },
];
let taskIndex = 0;
let money = 0;

const moneyEl = document.getElementById('money');
const taskEl = document.getElementById('task');
const infoEl = document.getElementById('info');

function dominantLoad() {
  if (loadTotal() <= 0.01) return null;
  return LAYERS.reduce((a, b) => (load[a] >= load[b] ? a : b));
}

function updateHud() {
  moneyEl.textContent = `Verdienst: ${money} €`;
  const t = tasks[taskIndex];
  taskEl.textContent = t
    ? `${t.name}: ${t.progress().toFixed(1)} / ${t.goal} m³`
    : 'Alle Aufgaben erledigt';
  const dom = dominantLoad();
  infoEl.textContent = `Löffel ${tipClearance.toFixed(2)} m über Gelände · Ladung ${loadTotal().toFixed(2)} / ${MAX_LOAD} m³${dom ? ` (${LABEL[dom]})` : ''} · LKW ${truckLoad.toFixed(1)} / ${TRUCK.cap} m³`;
}

function updateLoadVisual() {
  const total = loadTotal();
  if (total <= 0.005) { loadMesh.visible = false; return; }
  loadMesh.visible = true;
  const f = clamp(total / MAX_LOAD, 0.02, 1);
  loadMesh.scale.y = f * 0.42;
  loadMesh.position.y = -0.44 + f * 0.19;
  loadMat.color.copy(TINT[dominantLoad()]);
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

function dumpAt(dt, x, y, z) {
  const total = loadTotal();
  if (total <= 0) return;
  const frac = Math.min(1, (DUMP_RATE * dt) / total);
  // Über der Mulde: Material geht auf den LKW
  if (inTruckBed(x, z) && y > TRUCK.bedTop - 0.1) {
    let amount = 0;
    for (const L of LAYERS) {
      const a = load[L] * frac;
      load[L] -= a;
      amount += a;
    }
    truckLoad += amount;
    truckDelivered += amount;
    if (truckLoad >= TRUCK.cap) truckLoad = 0;   // voll: LKW fährt ab, kommt leer zurück
    return;
  }
  const cells = cellsInRadius(x, z, DUMP_RADIUS);
  if (!cells.length) return;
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

// Befehle zwischen -1 und 1, jeweils "positiv" = Richtung laut Name:
// tl / tr  = linke / rechte Raupe vor (+) / zurück (-)
// swing    = Drehkranz nach rechts (+)
// boom     = Ausleger heben (+)
// stick    = Stiel ausfahren (+)
// bucket   = Löffel einrollen (+) / kippen (-)
function readInput() {
  const i = { tl: 0, tr: 0, swing: 0, boom: 0, stick: 0, bucket: 0, dig: false, dump: false };

  // Tastatur
  if (keys.has('arrowup')) { i.tl += 1; i.tr += 1; }
  if (keys.has('arrowdown')) { i.tl -= 1; i.tr -= 1; }
  if (keys.has('arrowleft')) { i.tl -= 1; i.tr += 1; }     // links drehen
  if (keys.has('arrowright')) { i.tl += 1; i.tr -= 1; }    // rechts drehen
  if (keys.has('d')) i.swing += 1;
  if (keys.has('a')) i.swing -= 1;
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
    // Fahren: L2/R2 = Raupe vor, L1/R1 = Raupe zurück
    i.tl += btn(6) - btn(4);
    i.tr += btn(7) - btn(5);
    // Arm-Joysticks, ISO-Schema
    i.swing += ax(0);                  // linker Stick rechts = Drehkranz rechts
    const leftY = -ax(1);             // linker Stick vor = Stiel ausfahren
    const rightY = -ax(3);            // rechter Stick vor = Ausleger senken
    const rightX = -ax(2);            // rechter Stick links = Löffel einrollen
    if (SAE_PATTERN) {
      i.boom += leftY;                // SAE: linker Stick vor = Ausleger senken
      i.stick += -rightY;             // SAE: rechter Stick vor = Stiel ausfahren
    } else {
      i.stick += leftY;
      i.boom += -rightY;
    }
    i.bucket += rightX;
    i.dig = i.dig || btn(0) > 0.5;    // A: graben
    i.dump = i.dump || btn(1) > 0.5;  // B: abladen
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
  // Fahren: links vorwärts = Drehung nach rechts; rechte Raupe schneller = Drehung nach links
  const vl = inp.tl * TRACK_SPEED;
  const vr = inp.tr * TRACK_SPEED;
  heading += (vr - vl) * TRACK_TURN * dt;
  const v = ((vl + vr) / 2) * dt;
  chassis.position.x = clamp(chassis.position.x + Math.sin(heading) * v, 4, WORLD - 4);
  chassis.position.z = clamp(chassis.position.z + Math.cos(heading) * v, 4, WORLD - 4);
  chassis.position.y = heightAt(chassis.position.x, chassis.position.z);
  chassis.rotation.y = heading;

  // Raupenglieder laufen mit
  trackMats[0].map.offset.x -= (vl * dt) / 0.525;
  trackMats[1].map.offset.x -= (vr * dt) / 0.525;

  // Drehkranz: Drehung nach rechts ist negative Y-Drehung (Maschinen-rechts = -X)
  swing -= inp.swing * RATE.swing * dt;
  upper.rotation.y = swing;

  // Ausleger, Stiel, Löffel mit Gelenkgrenzen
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

  // Graben nur, wenn die Schneide im Boden steckt bzw. knapp darüber ist
  // Beim Graben füllt sich der Löffel schneller, wenn man ihn dabei einrollt
  if (inp.dig && inside && tipClearance <= 0.6) {
    digAt(dt * (0.35 + 0.65 * Math.max(0, inp.bucket)), tipW.x, tipW.z);
  }
  if (inp.dump && inside && loadTotal() > 0) dumpAt(dt, tipW.x, tipW.y, tipW.z);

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
  updateCylinders();
  updateLoadVisual();
  updateTruckVisual();
  beaconMat.emissiveIntensity = 0.3 + 0.7 * Math.max(0, Math.sin(now * 0.008));
  if (externalView) updateExternalCam();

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

// Außenansicht zum Prüfen des Modells (Testhilfe, im Spiel nicht genutzt)
let externalView = false;
window.__baggersimView = on => {
  externalView = on;
  if (on) {
    scene.attach(camera);
    camera.layers.enable(1);
  } else {
    camera.layers.disable(1);
    cabAnchor.add(camera);
    camera.position.set(0, 0, 0);
    camera.rotation.set(-0.45, Math.PI, 0);
  }
};
function updateExternalCam() {
  const h = heading;
  const fx = Math.sin(h), fz = Math.cos(h);     // Fahrtrichtung
  const rx = -Math.cos(h), rz = Math.sin(h);    // Maschinen-rechts
  const cx = chassis.position.x, cz = chassis.position.z;
  camera.position.set(cx + fx * 7 + rx * 6, 4.5, cz + fz * 7 + rz * 6);
  camera.lookAt(cx, 1.8, cz);
}

// Testhilfe: Zustand auslesen (für automatische Prüfung)
window.__baggersim = () => ({
  heading, swing, boomElev, stickRel, bucketRel,
  tip: [tipW.x, tipW.y, tipW.z],
  clearance: tipClearance,
  load: { ...load },
  removed: { ...removed },
  dumped: { ...dumped },
  money,
  chassis: [chassis.position.x, chassis.position.z],
  tipNdc: (() => { const v = tipW.clone(); v.project(camera); return [v.x, v.y, v.z]; })(),
});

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
