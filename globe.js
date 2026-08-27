import * as THREE from "three";

const canvas = document.getElementById("globe");
if (!canvas) throw new Error("no globe canvas");

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const COLORS = {
  wire:   0x3A4576,   // --rule-2
  dim:    0x2A3358,   // --rule
  core:   0x7CFFB2,   // --ok (rare, "trusted" packets)
  alert:  0xFF5A3C,   // --alert (the one that matters)
  bg:     0x000000    // transparent via renderer
};

const size = () => ({ w: canvas.clientWidth, h: canvas.clientHeight });

const renderer = new THREE.WebGLRenderer({
  canvas, antialias: true, alpha: true, powerPreference: "low-power"
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
camera.position.set(0, 0, 6.2);

const group = new THREE.Group();
scene.add(group);

// ---- wireframe sphere (latitude + longitude lines) ----
const RADIUS = 1.7;

const sphereGeom = new THREE.SphereGeometry(RADIUS, 48, 32);
const wireMat = new THREE.LineBasicMaterial({
  color: COLORS.wire, transparent: true, opacity: 0.35
});
const wire = new THREE.LineSegments(
  new THREE.WireframeGeometry(sphereGeom),
  wireMat
);
group.add(wire);

// inner solid sphere to give the wire some volume/depth
const inner = new THREE.Mesh(
  new THREE.SphereGeometry(RADIUS * 0.985, 48, 32),
  new THREE.MeshBasicMaterial({ color: 0x0B1020, transparent: true, opacity: 0.55 })
);
group.add(inner);

// ---- "nodes" (small dots scattered on the surface) ----
const NODE_COUNT = 70;
const nodeGeom = new THREE.BufferGeometry();
const nodePos = new Float32Array(NODE_COUNT * 3);
const nodes = [];
for (let i = 0; i < NODE_COUNT; i++) {
  // uniform on sphere
  const u = Math.random();
  const v = Math.random();
  const theta = 2 * Math.PI * u;
  const phi = Math.acos(2 * v - 1);
  const x = RADIUS * Math.sin(phi) * Math.cos(theta);
  const y = RADIUS * Math.sin(phi) * Math.sin(theta);
  const z = RADIUS * Math.cos(phi);
  nodePos[i*3+0] = x; nodePos[i*3+1] = y; nodePos[i*3+2] = z;
  nodes.push(new THREE.Vector3(x, y, z));
}
nodeGeom.setAttribute("position", new THREE.BufferAttribute(nodePos, 3));
const nodeMat = new THREE.PointsMaterial({
  color: 0x8893B8, size: 0.025, transparent: true, opacity: 0.85
});
const points = new THREE.Points(nodeGeom, nodeMat);
group.add(points);

// ---- arcs (traffic) ----
const arcs = []; // {line, t, speed, life, isAlert, geo}

function makeArc(a, b, isAlert) {
  const samples = 64;
  const positions = new Float32Array(samples * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: isAlert ? COLORS.alert : COLORS.core,
    transparent: true,
    opacity: 0.0
  });
  const line = new THREE.Line(geo, mat);
  group.add(line);
  return { line, t: 0, speed: 0.0035 + Math.random() * 0.0035, life: 1.0, isAlert, geo };
}

function updateArcGeometry(arc) {
  const samples = arc.geo.attributes.position.count;
  const a = arc._a, b = arc._b;
  // a curved arc bulging outward
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const len = a.distanceTo(b);
  const bulge = 0.18 + len * 0.35;
  mid.normalize().multiplyScalar(RADIUS + bulge);
  for (let i = 0; i < samples; i++) {
    const p = i / (samples - 1);
    // quadratic bezier
    const x = (1-p)*(1-p)*a.x + 2*(1-p)*p*mid.x + p*p*b.x;
    const y = (1-p)*(1-p)*a.y + 2*(1-p)*p*mid.y + p*p*b.y;
    const z = (1-p)*(1-p)*a.z + 2*(1-p)*p*mid.z + p*p*b.z;
    arc.geo.attributes.position.setXYZ(i, x, y, z);
  }
  arc.geo.attributes.position.needsUpdate = true;
}

function spawnArc(isAlert) {
  // pick two distinct nodes
  let i = Math.floor(Math.random() * nodes.length);
  let j = Math.floor(Math.random() * nodes.length);
  if (j === i) j = (j + 1) % nodes.length;
  const arc = makeArc(nodes[i], nodes[j], isAlert);
  arc._a = nodes[i];
  arc._b = nodes[j];
  updateArcGeometry(arc);
  arcs.push(arc);
}

// keep arc count bounded
function pruneOldest() {
  while (arcs.length > 14) {
    const old = arcs.shift();
    group.remove(old.line);
    old.geo.dispose();
    old.line.material.dispose();
  }
}

// ---- scheduling ----
// background traffic: ~1 every 600ms
// alert traffic: ~1 every 5500ms
let lastBg = 0, lastAlert = 0;

// ---- mouse parallax ----
const targetRot = { x: 0, y: 0 };
const curRot = { x: 0, y: 0 };
window.addEventListener("mousemove", (e) => {
  const nx = (e.clientX / window.innerWidth) - 0.5;
  const ny = (e.clientY / window.innerHeight) - 0.5;
  targetRot.y = nx * 0.6;
  targetRot.x = -ny * 0.35;
}, { passive: true });

// ---- resize ----
function resize() {
  const { w, h } = size();
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

// ---- frame loop ----
const clock = new THREE.Clock();

function tick() {
  const dt = clock.getDelta();
  const t = clock.elapsedTime;

  // ambient rotation
  if (!reduceMotion) {
    group.rotation.y += dt * 0.06;
  }

  // ease toward mouse
  curRot.x += (targetRot.x - curRot.x) * 0.05;
  curRot.y += (targetRot.y - curRot.y) * 0.05;
  group.rotation.x = curRot.x;

  // spawn
  if (t - lastBg > 0.6 && arcs.length < 12) {
    spawnArc(false);
    lastBg = t;
  }
  if (t - lastAlert > 5.5) {
    spawnArc(true);
    lastAlert = t;
  }

  // update arcs
  for (let k = arcs.length - 1; k >= 0; k--) {
    const a = arcs[k];
    a.t += a.speed;
    // fade in then out
    const fade = a.t < 0.15 ? a.t/0.15 : 1 - ((a.t - 0.15) / 0.85);
    a.line.material.opacity = Math.max(0, Math.min(1, fade)) * (a.isAlert ? 0.95 : 0.55);
    if (a.t >= 1) {
      group.remove(a.line);
      a.geo.dispose();
      a.line.material.dispose();
      arcs.splice(k, 1);
    }
  }
  pruneOldest();

  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

// initial arcs so the hero isn't empty
spawnArc(false);
spawnArc(false);
spawnArc(true);

if (!reduceMotion) {
  tick();
} else {
  // single static frame
  renderer.render(scene, camera);
}
