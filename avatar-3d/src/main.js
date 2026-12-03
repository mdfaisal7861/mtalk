import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Avatar } from './avatar/avatar.js';
import { Speech } from './speech.js';
import { exportGLB, download } from './exporter.js';
import './style.css';

// Hosted previews run in a sandboxed frame where downloads and the microphone
// are unavailable, so those two buttons are left out of that build.
if (import.meta.env.VITE_EMBED === '1') {
  document.getElementById('btn-export').remove();
  document.getElementById('btn-mic').remove();
}

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: new URLSearchParams(location.search).has('capture') });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
{
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#4a4d53');
  grad.addColorStop(0.55, '#34363b');
  grad.addColorStop(1, '#1d1e21');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  scene.background = t;
}
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
const HOME = { pos: new THREE.Vector3(0.55, 1.05, 3.9), target: new THREE.Vector3(0, 0.74, 0) };
camera.position.copy(HOME.pos);
const controls = new OrbitControls(camera, canvas);
controls.target.copy(HOME.target);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 1.3;
controls.maxDistance = 9;
controls.maxPolarAngle = Math.PI * 0.53;

scene.add(new THREE.HemisphereLight(0xdfe6f5, 0x3a3630, 0.9));
const key = new THREE.DirectionalLight(0xfff3e2, 2.6);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = key.shadow.camera.bottom = -1.5;
key.shadow.camera.right = key.shadow.camera.top = 1.5;
key.shadow.camera.near = 0.5;
key.shadow.camera.far = 12;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.012;
key.shadow.radius = 5;
scene.add(key, key.target);
const rim = new THREE.DirectionalLight(0x9db8ff, 1.3);
scene.add(rim, rim.target);
const KEY_OFFSET = new THREE.Vector3(1.8, 4.2, 3.2);
const RIM_OFFSET = new THREE.Vector3(-2.5, 2.4, -3.5);

// ground: soft disc with a faint grid so movement reads clearly
{
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = '#3b3e44';
  g.fillRect(0, 0, 1024, 1024);
  g.strokeStyle = 'rgba(255,255,255,0.055)';
  g.lineWidth = 2;
  for (let i = 0; i <= 1024; i += 64) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 1024); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(1024, i); g.stroke();
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const a = document.createElement('canvas');
  a.width = a.height = 256;
  const ag = a.getContext('2d');
  const rg = ag.createRadialGradient(128, 128, 30, 128, 128, 128);
  rg.addColorStop(0, '#fff');
  rg.addColorStop(0.7, '#aaa');
  rg.addColorStop(1, '#000');
  ag.fillStyle = rg;
  ag.fillRect(0, 0, 256, 256);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(8, 72),
    new THREE.MeshStandardMaterial({ map, alphaMap: new THREE.CanvasTexture(a), transparent: true, roughness: 0.92, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.name = 'Ground';
  scene.add(ground);
}

const avatar = new Avatar();
scene.add(avatar.root);
const speech = new Speech(avatar);

const marker = new THREE.Mesh(
  new THREE.RingGeometry(0.1, 0.13, 40),
  new THREE.MeshBasicMaterial({ color: 0x8fb4ea, transparent: true, opacity: 0.9, depthWrite: false }),
);
marker.rotation.x = -Math.PI / 2;
marker.position.y = 0.004;
marker.visible = false;
scene.add(marker);

// ---- input ----------------------------------------------------------------------
const keys = new Set();
const stick = { x: 0, y: 0 };
let runLock = false;
let walkTarget = null;

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  keys.add(e.code);
  if (e.code === 'Space') { e.preventDefault(); avatar.jump(); }
  const hot = { Digit1: 'wave', Digit2: 'namaste', Digit3: 'dance', Digit4: 'clap', Digit5: 'nod', Digit6: 'shake' }[e.code];
  if (hot) act(hot);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

const joy = document.getElementById('joystick');
const knob = joy.querySelector('.knob');
{
  let id = null;
  const set = (e) => {
    const r = joy.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    stick.x = x; stick.y = -y;
    knob.style.transform = `translate(${x * 31}px, ${y * 31}px)`;
    walkTarget = null; marker.visible = false;
  };
  const end = () => { id = null; stick.x = stick.y = 0; knob.style.transform = ''; };
  joy.addEventListener('pointerdown', (e) => { id = e.pointerId; joy.setPointerCapture(id); set(e); });
  joy.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
  joy.addEventListener('pointerup', end);
  joy.addEventListener('pointercancel', end);
}

// tap (not drag) on the ground walks there
{
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 350;
    down = null;
    if (moved > 7 || !quick) return;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    if (ray.ray.intersectPlane(plane, hit) && hit.distanceTo(camera.position) < 40) {
      if (hit.length() > 5) hit.setLength(5); // stay on the stage
      walkTarget = hit.clone();
      marker.position.set(hit.x, 0.004, hit.z);
      marker.visible = true;
    }
  });
}

const fwd = new THREE.Vector3();
function readInput() {
  let x = stick.x, y = stick.y;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  const m = Math.hypot(x, y);
  if (m > 0.08) {
    if (m > 1) { x /= m; y /= m; }
    walkTarget = null; marker.visible = false;
    fwd.subVectors(controls.target, camera.position).setY(0).normalize();
    const run = runLock || keys.has('ShiftLeft') || keys.has('ShiftRight') || Math.hypot(stick.x, stick.y) > 0.92;
    return { x: -fwd.z * x + fwd.x * y, z: fwd.x * x + fwd.z * y, run };
  }
  if (walkTarget) {
    const dx = walkTarget.x - avatar.root.position.x, dz = walkTarget.z - avatar.root.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.1) { walkTarget = null; marker.visible = false; return { x: 0, z: 0, run: false }; }
    const k = Math.min(1, dist / 0.35) / dist;
    return { x: dx * k, z: dz * k, run: runLock || dist > 2.4 };
  }
  return { x: 0, z: 0, run: false };
}

// ---- UI ---------------------------------------------------------------------------
const actionButtons = [...document.querySelectorAll('[data-act]')];
function act(name) {
  const started = avatar.play(name);
  actionButtons.forEach((b) => b.classList.toggle('on', started && b.dataset.act === name));
}
avatar.onGestureEnd = () => actionButtons.forEach((b) => b.classList.remove('on'));
actionButtons.forEach((b) => b.addEventListener('click', () => act(b.dataset.act)));

const moodButtons = [...document.querySelectorAll('[data-mood]')];
function setMood(name) {
  avatar.setExpression(name);
  moodButtons.forEach((b) => b.classList.toggle('on', b.dataset.mood === name));
}
moodButtons.forEach((b) => b.addEventListener('click', () => setMood(b.dataset.mood)));

document.getElementById('btn-jump').addEventListener('click', () => avatar.jump());
const runBtn = document.getElementById('btn-run');
runBtn.addEventListener('click', () => { runLock = !runLock; runBtn.setAttribute('aria-pressed', String(runLock)); });

const bubble = document.getElementById('bubble');
speech.onText = (text) => { bubble.textContent = text; bubble.hidden = !text; };
const sayInput = document.getElementById('say');
document.getElementById('talk').addEventListener('submit', (e) => {
  e.preventDefault();
  sayInput.blur();
  speech.speak(sayInput.value);
});

const micBtn = document.getElementById('btn-mic');
micBtn?.addEventListener('click', async () => {
  try {
    const on = await speech.toggleMic();
    micBtn.setAttribute('aria-pressed', String(on));
  } catch (err) {
    micBtn.setAttribute('aria-pressed', 'false');
    speech.onText('Microphone permission was not granted.');
    setTimeout(() => { if (!speech.speaking) speech.onText(''); }, 2500);
  }
});

function resetCamera() {
  const p = avatar.root.position;
  camera.position.copy(HOME.pos).add(p);
  controls.target.copy(HOME.target).add(p);
}
document.getElementById('btn-cam').addEventListener('click', resetCamera);

const exportBtn = document.getElementById('btn-export');
exportBtn?.addEventListener('click', async () => {
  const label = exportBtn.textContent;
  exportBtn.disabled = true;
  exportBtn.textContent = 'Building…';
  try {
    download(await exportGLB(avatar), 'mtalk-avatar.glb');
  } catch (err) {
    console.error(err);
    exportBtn.textContent = 'Export failed';
    await new Promise((r) => setTimeout(r, 1800));
  }
  exportBtn.textContent = label;
  exportBtn.disabled = false;
});

// ---- loop -------------------------------------------------------------------------
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // keep the whole figure in view on tall phone screens
  const portrait = w / h < 0.8;
  camera.fov = portrait ? 44 : 32;
  camera.updateProjectionMatrix();
  // on phones the control panel covers the bottom, so aim lower to lift the figure
  const aim = portrait ? 0.46 : 0.74;
  controls.target.y += aim - HOME.target.y;
  HOME.target.y = aim;
}
window.addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
const last = avatar.root.position.clone();
const tmp = new THREE.Vector3();
let paused = false;

function frame(dt) {
  speech.update(dt);
  avatar.update(dt, readInput(), camera);

  // camera and lights travel with the character
  tmp.subVectors(avatar.root.position, last);
  camera.position.add(tmp);
  controls.target.add(tmp);
  last.copy(avatar.root.position);
  controls.update();
  key.target.position.copy(avatar.root.position);
  key.position.copy(avatar.root.position).add(KEY_OFFSET);
  rim.target.position.copy(avatar.root.position);
  rim.position.copy(avatar.root.position).add(RIM_OFFSET);

  renderer.render(scene, camera);

  if (!bubble.hidden) {
    avatar.headTop(tmp).project(camera);
    bubble.style.left = `${(tmp.x * 0.5 + 0.5) * window.innerWidth}px`;
    bubble.style.top = `${Math.max(70, (-tmp.y * 0.5 + 0.5) * window.innerHeight - 10)}px`;
  }
}
renderer.setAnimationLoop(() => { if (!paused) frame(clock.getDelta()); });

setTimeout(() => { if (!avatar.gesture) act('wave'); }, 700);

// Small API for embedding the avatar elsewhere (and for automated checks).
window.mtalkAvatar = {
  avatar, speech, scene, camera, controls, renderer,
  play: act,
  say: (text) => speech.speak(text),
  mood: setMood,
  walkTo: (x, z) => { walkTarget = new THREE.Vector3(x, 0, z); },
  exportGLB: () => exportGLB(avatar),
  pause: (v) => { paused = v; },
  step: frame,
};
