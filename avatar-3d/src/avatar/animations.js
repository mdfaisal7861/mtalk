import { lerp, clamp, smoothstep } from './geometry.js';

/*
 * A pose is a plain object: { JointName: [x, y, z] euler, hipsPos: [x, y, z] }.
 * Missing joints mean "rest" (T-pose). Joints ending in R are written in the
 * same convention as their left twin and mirrored when applied, so
 * symmetrical poses use identical numbers on both sides.
 *
 * Left-arm conventions (arm along +x in the T-pose):
 *   shoulder z < 0 lowers the arm, shoulder x < 0 swings a lowered arm forward,
 *   elbow y < 0 bends the forearm forward, elbow z > 0 bends it upward.
 * Legs: hip x < 0 swings forward, knee x > 0 bends.
 */

const LEG_LEN = 0.22;
const TAU = Math.PI * 2;

export function setArm(p, s, sh, el = [0, 0, 0], wr = [0, 0, 0], curl = 0.45) {
  p['Shoulder' + s] = sh;
  p['Elbow' + s] = el;
  p['Wrist' + s] = wr;
  p['Fingers' + s] = [0, 0, -curl];
}

export function setLeg(p, s, hip, knee = 0, ankle = 0, roll = 0) {
  p['Hip' + s] = [hip, 0, roll];
  p['Knee' + s] = [knee, 0, 0];
  p['Ankle' + s] = [ankle, 0, 0];
}

/** Bend both knees by `a` keeping the feet flat and planted. */
function crouch(p, a) {
  setLeg(p, 'L', -a, 2 * a, -a);
  setLeg(p, 'R', -a, 2 * a, -a);
  p.hipsPos = [0, -LEG_LEN * (1 - Math.cos(a)), 0];
}

export function idlePose(t) {
  const br = Math.sin(t * 1.7);
  const p = {};
  p.Hips = [0, 0, 0.012 * Math.sin(t * 0.6)];
  p.Torso = [0.012 * br, 0.02 * Math.sin(t * 0.37), -0.012 * Math.sin(t * 0.6)];
  p.Head = [0.015 * Math.sin(t * 0.9 + 1) - 0.01 * br, 0.03 * Math.sin(t * 0.43), 0.012 * Math.sin(t * 0.55)];
  setArm(p, 'L', [0.05 * Math.sin(t * 0.8), 0, -(1.2 + 0.02 * br)], [0, -0.3, 0]);
  setArm(p, 'R', [0.05 * Math.sin(t * 0.8 + 1.3), 0, -(1.2 + 0.02 * br)], [0, -0.3, 0]);
  setLeg(p, 'L', 0, 0, 0, 0.03);
  setLeg(p, 'R', 0, 0, 0, 0.03);
  p.hipsPos = [0, 0.003 * br, 0];
  return p;
}

/** Walk / run cycle. phase in radians, run 0..1 blends walk into run. */
export function walkPose(phase, run = 0) {
  const A = lerp(0.55, 0.95, run);
  const K = lerp(0.95, 1.75, run);
  const B = lerp(0.6, 1.15, run);
  const p = {};
  const leg = (s, ph) => {
    const sn = Math.sin(ph);
    const hip = -A * sn - lerp(0.02, 0.18, run);
    const knee = 0.12 + K * Math.pow(Math.max(0, Math.cos(ph - 0.25)), 1.3);
    const ankle = -(hip + knee) * 0.55 + 0.25 * Math.max(0, -Math.sin(ph + 0.6));
    setLeg(p, s, hip, knee, ankle);
  };
  leg('L', phase);
  leg('R', phase + Math.PI);
  const s = Math.sin(phase), c = Math.cos(phase);
  const lean = lerp(0.06, 0.3, run);
  const tw = lerp(0.12, 0.22, run);
  p.Hips = [0, -0.5 * tw * s, 0.035 * c];
  p.Torso = [lean, 1.5 * tw * s, -0.03 * c];
  p.Head = [-lean * 0.75, -tw * s, 0];
  const elbow = lerp(0.45, 1.5, run);
  setArm(p, 'L', [B * s - 0.05, 0, -lerp(1.2, 1.12, run)], [0, -elbow - 0.25 * Math.max(0, -s), 0], [0, 0, 0], lerp(0.5, 1.2, run));
  setArm(p, 'R', [-B * s - 0.05, 0, -lerp(1.2, 1.12, run)], [0, -elbow - 0.25 * Math.max(0, s), 0], [0, 0, 0], lerp(0.5, 1.2, run));
  const drop = LEG_LEN * (1 - Math.cos(A * s)) * 0.9;
  p.hipsPos = [0, -drop - 0.012 + run * 0.035 * Math.abs(c), 0];
  return p;
}

export const JUMP = { crouch: 0.16, vy: 2.7, g: 8.2, land: 0.24 };
JUMP.air = (2 * JUMP.vy) / JUMP.g;
JUMP.total = JUMP.crouch + JUMP.air + JUMP.land;

export function jumpPose(t) {
  const p = {};
  const armsDown = (lift) => {
    for (const s of ['L', 'R']) setArm(p, s, [0.5 - lift * 0.5, 0, -1.15 + lift * 1.55], [0, -0.5 + lift * 0.3, lift * 0.5], [0, 0, 0], 0.2);
  };
  if (t < JUMP.crouch) {
    const k = smoothstep(0, JUMP.crouch, t);
    crouch(p, 0.75 * k);
    p.Torso = [0.3 * k, 0, 0];
    p.Head = [-0.2 * k, 0, 0];
    armsDown(0);
    for (const s of ['L', 'R']) p['Shoulder' + s][0] = 0.5 * k;
    return p;
  }
  const ta = t - JUMP.crouch;
  if (ta < JUMP.air) {
    const y = JUMP.vy * ta - 0.5 * JUMP.g * ta * ta;
    const u = ta / JUMP.air;
    const tuck = Math.sin(Math.PI * u);
    const ext = smoothstep(0, 0.2, u);
    setLeg(p, 'L', -0.55 * tuck, 1.1 * tuck, 0.5 * (1 - tuck) + 0.2);
    setLeg(p, 'R', -0.35 * tuck, 0.9 * tuck, 0.5 * (1 - tuck) + 0.2);
    p.Torso = [lerp(0.3, -0.08, ext), 0, 0];
    p.Head = [lerp(-0.2, -0.12, ext), 0, 0];
    armsDown(ext * (0.6 + 0.4 * tuck));
    p.hipsPos = [0, y, 0];
    return p;
  }
  const k = 1 - smoothstep(0, JUMP.land, t - JUMP.crouch - JUMP.air);
  const squash = Math.sin(Math.PI * Math.pow(1 - k, 0.6)) * 0.65;
  crouch(p, squash);
  p.Torso = [0.25 * squash, 0, 0];
  p.Head = [-0.15 * squash, 0, 0];
  armsDown(0.25 * k);
  return p;
}

// ---- gestures ------------------------------------------------------------------
function wave(t) {
  const p = {};
  const w = Math.sin(t * 9.5);
  setArm(p, 'R', [0, 0, 0.12], [0, 0, 0.95 + 0.38 * w], [-1.45, 0, 0.15 * w], 0);
  p.Head = [0, -0.1, -0.12];
  p.Torso = [0, -0.06, -0.05];
  return p;
}

// palms pressed together in front of the chest / held a hand-width apart
const HANDS_TOGETHER = [[0.086, -1.576, -0.775], [0, -0.869, 0.126], [0.195, -0.69, 1.529]];
const HANDS_APART = [[0.473, -1.107, -0.583], [0, -1.169, 0.305], [0.218, -0.924, 1.268]];
const handsPose = (w) => HANDS_TOGETHER.map((r, i) => r.map((v, j) => lerp(v, HANDS_APART[i][j], w)));

function namaste(t, dur) {
  const p = {};
  const bow = smoothstep(0.5, 1.1, t) * (1 - smoothstep(dur - 1.0, dur - 0.4, t));
  for (const s of ['L', 'R']) setArm(p, s, ...handsPose(0), 0);
  p.Torso = [0.16 * bow, 0, 0];
  p.Head = [0.14 * bow, 0, 0];
  return p;
}

function clap(t) {
  const p = {};
  const open = 0.5 - 0.5 * Math.cos(t * 13);
  for (const s of ['L', 'R']) setArm(p, s, ...handsPose(open), 0);
  p.Head = [0.04 * Math.sin(t * 13), 0, 0.05 * Math.sin(t * 3)];
  p.Torso = [0.04, 0, 0.03 * Math.sin(t * 6.5)];
  return p;
}

function nod(t) {
  return { Head: [0.26 * Math.sin(t * 8) * Math.exp(-t * 0.5) + 0.05, 0, 0] };
}

function shake(t) {
  return { Head: [0.03, 0.42 * Math.sin(t * 8.5) * Math.exp(-t * 0.4), 0] };
}

function dance(t) {
  const p = {};
  const beat = t * 2.1 * TAU * 0.5;      // one sway per two beats
  const s = Math.sin(beat), s2 = Math.sin(beat * 2);
  const bounce = 0.28 + 0.2 * Math.abs(s2);
  setLeg(p, 'L', -bounce + 0.1 * s, 2 * bounce, -bounce, 0.1 - 0.12 * s);
  setLeg(p, 'R', -bounce - 0.1 * s, 2 * bounce, -bounce, 0.1 + 0.12 * s);
  p.hipsPos = [0.03 * s, -LEG_LEN * (1 - Math.cos(bounce)), 0];
  p.Hips = [0, 0.22 * s, 0.1 * s];
  p.Torso = [0.05, -0.35 * s, -0.16 * s];
  p.Head = [0.08 * s2, 0.15 * s, 0.1 * s];
  const up = (k) => [[-0.2, -0.3, 0.25 + 0.35 * k], [0, 0, 1.0 + 0.4 * Math.sin(beat * 2)], [-1.2, 0, 0], 0.9];
  const low = (k) => [[-0.5 - 0.3 * k, -0.2, -0.85], [0, -1.5 + 0.4 * Math.sin(beat * 2), 0], [0, 0, 0], 0.9];
  const mix = (a, b, w) => a.map((v, i) => (Array.isArray(v) ? v.map((x, j) => lerp(x, b[i][j], w)) : lerp(v, b[i], w)));
  const wl = smoothstep(-0.5, 0.5, s);
  setArm(p, 'L', ...mix(low(-s), up(s), wl));
  setArm(p, 'R', ...mix(low(s), up(-s), 1 - wl));
  return p;
}

export const GESTURES = {
  wave: { fn: wave, duration: 2.6, mood: 'happy' },
  namaste: { fn: namaste, duration: 3.0, mood: 'happy' },
  clap: { fn: clap, duration: 2.4, mood: 'happy' },
  nod: { fn: nod, duration: 1.6 },
  shake: { fn: shake, duration: 1.7 },
  dance: { fn: dance, duration: Infinity, loop: 4 / 2.1, fullBody: true, mood: 'happy' },
};

/** Small additive motion while speaking, in pose format. */
export function talkAdd(t, w, energy) {
  const e = clamp(energy * 1.5);
  const g = 0.5 + 0.5 * Math.sin(t * 1.9);
  return {
    Head: [0.05 * Math.sin(t * 6.3) * e * w, 0.07 * Math.sin(t * 1.3) * w, 0.04 * Math.sin(t * 2.1) * w],
    Torso: [0.02 * w, 0.03 * Math.sin(t * 1.3) * w, 0],
    ShoulderL: [-0.35 * w * g, 0, 0.12 * w * g],
    ElbowL: [0, -0.9 * w * g, 0],
    WristL: [-0.5 * w * g, 0, 0],
    FingersL: [0, 0, 0.3 * w],
    ShoulderR: [-0.3 * w * (1 - g), 0, 0.1 * w * (1 - g)],
    ElbowR: [0, -0.8 * w * (1 - g), 0],
    WristR: [-0.5 * w * (1 - g), 0, 0],
    FingersR: [0, 0, 0.3 * w],
  };
}

/** Clips baked for GLB export: { name, duration, pose(t) }. */
export const EXPORT_CLIPS = [
  { name: 'Idle', duration: TAU / 0.6 / 2, pose: (t) => idlePose(t) },
  { name: 'Walk', duration: 0.95, pose: (t) => walkPose((t / 0.95) * TAU, 0) },
  { name: 'Run', duration: 0.58, pose: (t) => walkPose((t / 0.58) * TAU, 1) },
  { name: 'Jump', duration: JUMP.total, pose: (t) => over(idlePose(0), jumpPose(t), 1) },
  { name: 'Wave', duration: 2.6, pose: (t) => over(idlePose(t), wave(t), env(t, 2.6)) },
  { name: 'Namaste', duration: 3.0, pose: (t) => over(idlePose(t), namaste(t, 3.0), env(t, 3.0)) },
  { name: 'Clap', duration: 2.4, pose: (t) => over(idlePose(t), clap(t), env(t, 2.4)) },
  { name: 'Nod', duration: 1.6, pose: (t) => over(idlePose(t), nod(t), env(t, 1.6)) },
  { name: 'Shake', duration: 1.7, pose: (t) => over(idlePose(t), shake(t), env(t, 1.7)) },
  { name: 'Dance', duration: (4 / 2.1) * 2, pose: (t) => dance(t) },
  { name: 'Talk', duration: 4, talk: true, pose: (t) => add(idlePose(t), talkAdd(t, env(t, 4), 0.6)) },
];

const env = (t, d, f = 0.3) => smoothstep(0, f, t) * (1 - smoothstep(d - f, d, t));
const ZERO = [0, 0, 0];

/** Blend pose b over a with weight w, only on the joints b defines. */
export function over(a, b, w) {
  const out = { ...a };
  for (const k in b) {
    const x = a[k] || ZERO, y = b[k];
    out[k] = [lerp(x[0], y[0], w), lerp(x[1], y[1], w), lerp(x[2], y[2], w)];
  }
  return out;
}

/** Full crossfade between two poses over the union of their joints. */
export function mix(a, b, w) {
  if (w <= 0) return a;
  if (w >= 1) return b;
  const out = {};
  for (const k in a) if (!(k in b)) { const x = a[k]; out[k] = [x[0] * (1 - w), x[1] * (1 - w), x[2] * (1 - w)]; }
  for (const k in b) {
    const x = a[k] || ZERO, y = b[k];
    out[k] = [lerp(x[0], y[0], w), lerp(x[1], y[1], w), lerp(x[2], y[2], w)];
  }
  return out;
}

export function add(a, b) {
  const out = { ...a };
  for (const k in b) {
    const x = a[k] || ZERO, y = b[k];
    out[k] = [x[0] + y[0], x[1] + y[1], x[2] + y[2]];
  }
  return out;
}
