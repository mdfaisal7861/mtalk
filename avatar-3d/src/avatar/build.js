import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  shapedSphere, superEllipsoid, superPoint, lockTube, lockProfile,
  smoothstep, pl, sdBox, lerp,
} from './geometry.js';

/*
 * The character is modelled in a T-pose, facing +z, feet on y = 0, about 1.42
 * units tall. All coordinates below are absolute T-pose positions; joints()
 * and put() convert them to parent-local offsets.
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---- skull -----------------------------------------------------------------
const SK = { c: V(0, 0.915, 0), r: V(0.255, 0.335, 0.29), p: 2.8 };

function skullPoint(dir, out) {
  superPoint(dir, SK.r, SK.p, out);
  // tuck the lower back of the head in towards the neck
  const n = 1 / Math.hypot(dir.x, dir.y, dir.z);
  return out.multiplyScalar(1 - 0.3 * smoothstep(-0.15, -0.95, dir.y * n) * smoothstep(0.25, -0.5, dir.z * n));
}

/** z of the face surface (absolute) at absolute x, y. */
export function faceZ(x, y) {
  const s = 1 - Math.pow(Math.abs(x / SK.r.x), SK.p) - Math.pow(Math.abs((y - SK.c.y) / SK.r.y), SK.p);
  return SK.r.z * Math.pow(Math.max(s, 0), 1 / SK.p);
}

const angleFromFront = (p) => (Math.atan2(Math.abs(p.x), p.z) * 180) / Math.PI;

// Upper edge of the beard (absolute y) against the angle from the face centre.
const BEARD_TOP = [[0, 0.787], [13, 0.8], [22, 0.785], [30, 0.81], [38, 0.86], [45, 0.9], [60, 0.925], [80, 0.95], [86, 1.3], [180, 1.3]];
// Lower edge of the hair.
const HAIRLINE = [[0, 1.15], [35, 1.15], [45, 1.13], [60, 1.02], [75, 0.955], [86, 0.93], [90, 0.985], [101, 0.985], [109, 0.76], [180, 0.7]];

/** Signed distance into the beard, in model units (positive = bearded). */
function beardMask(p) {
  const ya = p.y + SK.c.y;
  const a = angleFromFront(p);
  let m = pl(BEARD_TOP, a) - ya;
  const aMax = 93 + 40 * smoothstep(0.88, 0.8, ya);
  m = Math.min(m, (aMax - a) * 0.0045);
  if (p.z > 0) {
    const x = Math.abs(p.x);
    // opening around the mouth: a band under the moustache plus two side tabs
    const cut = Math.min(sdBox(x, ya, 0, 0.727, 0.08, 0.02, 0.012), sdBox(x, ya, 0.062, 0.695, 0.016, 0.024, 0.012));
    m = Math.min(m, cut);
  }
  return m;
}

function hairMask(p) {
  return p.y + SK.c.y - pl(HAIRLINE, angleFromFront(p));
}

// ---- textures ----------------------------------------------------------------
function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// small deterministic RNG so the model is identical on every load
function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function denimTexture() {
  const r = rng(7);
  const t = canvasTexture(256, (g, n) => {
    g.fillStyle = '#4f7ec6';
    g.fillRect(0, 0, n, n);
    for (let i = 0; i < 2600; i++) {
      const x = r() * n, y = r() * n, h = 6 + r() * 26;
      g.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(20,45,110,0.08)';
      g.fillRect(x, y, 1, h);
    }
    for (let i = 0; i < 900; i++) {
      g.fillStyle = 'rgba(255,255,255,0.05)';
      g.fillRect(r() * n, r() * n, 3 + r() * 5, 1);
    }
  });
  t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(2, 2);
  return t;
}

function fuzzTexture() {
  const r = rng(21);
  const t = canvasTexture(256, (g, n) => {
    g.fillStyle = '#808080';
    g.fillRect(0, 0, n, n);
    for (let i = 0; i < 5200; i++) {
      const x = r() * n, y = r() * n, l = 3 + r() * 7, a = Math.PI / 2 + (r() - 0.5) * 0.9;
      const v = Math.floor(r() * 255);
      g.strokeStyle = `rgba(${v},${v},${v},0.55)`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
  });
  t.repeat.set(7, 5);
  return t;
}

// ---- mouth (one mesh, four morph targets) ----------------------------------------
export const MOUTH_TARGETS = ['open', 'wide', 'round', 'smile'];

function buildMouth(material) {
  const N = 24;
  const yc = 0.733;
  const col = {
    lip: new THREE.Color(0xa9665a),
    dark: new THREE.Color(0x240a0d),
    tongue: new THREE.Color(0xd4707a),
    teeth: new THREE.Color(0xf6f2ea),
  };
  const width = (P) => 0.05 * (1 + 0.3 * P.wide - 0.35 * P.round + 0.12 * P.smile);
  const curl = (P, x) => P.smile * 0.014 * x * x;
  // each strip returns [x, yUpper, yLower] for u in -1..1; everything is linear in P
  const strips = [
    { c: col.lip, z: 0.002, f: (P, u, e) => [u * (width(P) + 0.004), yc + curl(P, u) + (0.004 * P.open + 0.0045) * e, yc + curl(P, u) - (0.0036 * P.open * 10 + 0.006) * e] },
    { c: col.dark, z: 0.003, f: (P, u, e) => [u * width(P), yc + curl(P, u) + (0.004 * P.open + 0.0012) * e, yc + curl(P, u) - (0.036 * P.open + 0.0012) * e] },
    { c: col.tongue, z: 0.0036, f: (P, u, e) => { const yl = yc + curl(P, u * 0.6) - 0.033 * P.open * e; return [u * 0.6 * width(P), yl + 0.013 * P.open * e, yl]; } },
    { c: col.teeth, z: 0.0042, f: (P, u, e) => { const yu = yc + curl(P, u * 0.82) + 0.004 * P.open * e; return [u * 0.82 * width(P), yu, yu - 0.011 * P.open * e]; } },
  ];
  const zero = { open: 0, wide: 0, round: 0, smile: 0 };
  const evaluate = (P, zRef) => {
    const out = [];
    let k = 0;
    for (const s of strips) {
      for (let i = 0; i <= N; i++) {
        const u = (i / N) * 2 - 1;
        const e = Math.sqrt(Math.max(0, 1 - u * u));
        const [x, yu, yl] = s.f(P, u, e);
        for (const y of [yu, yl]) {
          const z = zRef ? zRef[k] : faceZ(x, y) + s.z;
          out.push(x, y, z);
          k += 3;
        }
      }
    }
    return out;
  };
  const base = evaluate(zero);
  const zRef = [];
  for (let i = 0; i < base.length; i += 3) { zRef[i] = base[i + 2]; }
  const colors = [];
  const index = [];
  strips.forEach((s, si) => {
    const o = si * (N + 1) * 2;
    for (let i = 0; i <= N; i++) colors.push(s.c.r, s.c.g, s.c.b, s.c.r, s.c.g, s.c.b);
    for (let i = 0; i < N; i++) {
      const a = o + i * 2, b = a + 1, c = a + 2, d = a + 3;
      index.push(a, b, c, c, b, d);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(base, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(base.length / 3).fill([0, 0, 1]).flat(), 3));
  geo.setIndex(index);
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = MOUTH_TARGETS.map((name) => {
    const target = evaluate({ ...zero, [name]: 1 }, zRef);
    const delta = target.map((v, i) => (i % 3 === 2 ? 0 : v - base[i]));
    const attr = new THREE.Float32BufferAttribute(delta, 3);
    attr.name = name;
    return attr;
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  return mesh;
}

// ---- hair ----------------------------------------------------------------------
function buildHairVolume() {
  const parts = [];
  const tmp = V(0, 0, 0);
  const onSkull = (x, y, z) => skullPoint(tmp.set(x, y, z).normalize(), V(0, 0, 0)).add(SK.c);
  const jit = rng(3);

  // long locks swept from the front hairline over the top and down to the nape
  const n = 13;
  for (let i = 0; i < n; i++) {
    const s = (i / (n - 1)) * 2 - 1;
    const yTop = 1.13 + 0.25 * Math.sqrt(1 - 0.85 * s * s) + 0.022 * Math.exp(-Math.pow((s - 0.3) / 0.5, 2)) + (jit() - 0.5) * 0.012;
    const zb = -0.355 * Math.sqrt(1 - 0.45 * s * s);
    const p0 = onSkull(0.22 * s, 0.25, 0.2).multiplyScalar(1).add(V(0, -0.012, -0.03));
    const pts = [
      p0,
      V(p0.x + 0.012 * s, p0.y + 0.09 + 0.03 * (1 - s * s), p0.z + 0.06),
      V(0.25 * s, yTop, 0.1),
      V(0.262 * s, yTop - 0.012, -0.12),
      V(0.265 * s, lerp(1.2, yTop - 0.13, 0.7), zb * 0.87),
      V(0.265 * s, 1.03, zb),
      V(0.22 * s, 0.85, zb * 0.8),
      V(0.15 * s, 0.75, zb * 0.55),
    ];
    // gentle sideways sweep so the quiff is not perfectly symmetric
    pts.forEach((p, k) => { p.x += 0.03 * Math.sin((Math.PI * k) / (pts.length - 1)) * (1 - 0.3 * s); });
    parts.push(lockTube(pts, { ref: V(1, 0, 0), rs: 0.047, rn: 0.042, seg: 44, radial: 12, profile: lockProfile(0.95, 0.4) }));
  }

  // side locks from the temple back around the head
  for (const sx of [1, -1]) {
    for (let j = 0; j < 3; j++) {
      const h = 1.18 - j * 0.07;
      const pts = [
        V(0.235 * sx, h + 0.01, 0.1 - j * 0.03),
        V(0.25 * sx, h, 0.0),
        V(0.262 * sx, h - 0.03, -0.17),
        V(0.2 * sx, h - 0.1, -0.31),
        V(0.1 * sx, h - 0.2, -0.3),
      ];
      parts.push(lockTube(pts, { ref: V(0, 1, 0), rs: 0.066, rn: 0.034, seg: 30, radial: 12, profile: lockProfile(0.35, 0.5) }));
    }
  }

  // filler so no gaps open between locks
  const filler = superEllipsoid(0.275, 0.26, 0.3, 2.2, 40, 28);
  filler.translate(0.01, 1.12, -0.08);
  filler.deleteAttribute('uv');
  parts.push(filler);
  return mergeGeometries(parts);
}

// ---- assembly -------------------------------------------------------------------
export function buildAvatar() {
  const root = new THREE.Group();
  root.name = 'Avatar';
  const joints = {};
  const abs = new Map([[root, V(0, 0, 0)]]);

  const joint = (name, parent, x, y, z) => {
    const g = new THREE.Group();
    g.name = name;
    const pa = abs.get(parent);
    g.position.set(x - pa.x, y - pa.y, z - pa.z);
    abs.set(g, V(x, y, z));
    parent.add(g);
    joints[name] = g;
    return g;
  };
  const put = (parent, mesh, name, x = 0, y = 0, z = 0) => {
    const pa = abs.get(parent);
    mesh.position.set(x - pa.x, y - pa.y, z - pa.z);
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  };

  // materials
  const std = (color, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });
  const M = {
    skin: std(0xf0c9a2, 0.5),
    skinDark: std(0xdba987, 0.6),
    hair: std(0x16120f, 0.36),
    beard: std(0x14110f, 0.82, { bumpMap: fuzzTexture(), bumpScale: 1.6 }),
    brow: std(0x120f0d, 0.6),
    shirt: std(0x161616, 0.78),
    jeans: std(0xffffff, 0.85, { map: denimTexture() }),
    shoe: std(0x121212, 0.42),
    sole: std(0x060606, 0.8),
    eyeWhite: std(0xfbfbf8, 0.25),
    iris: std(0x6f9a3c, 0.3),
    pupil: std(0x0a0a0a, 0.2),
    glint: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    frame: std(0x0e0e0e, 0.3, { metalness: 0.7 }),
    gold: std(0xc8a45c, 0.3, { metalness: 0.9 }),
    lens: std(0xd6ecff, 0.05, { transparent: true, opacity: 0.03, depthWrite: false }),
    mouth: std(0xffffff, 0.55, { vertexColors: true, side: THREE.DoubleSide }),
  };

  // ---- skeleton ----
  const hips = joint('Hips', root, 0, 0.33, 0);
  const torso = joint('Torso', hips, 0, 0.36, 0);
  const head = joint('Head', torso, 0, 0.62, 0);

  // ---- torso ----
  put(torso, new THREE.Mesh(superEllipsoid(0.14, 0.165, 0.112, 4, 48, 32), M.shirt), 'Shirt', 0, 0.468, 0);
  put(torso, new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.078, 0.12, 24), M.skin), 'Neck', 0, 0.61, 0);
  put(hips, new THREE.Mesh(superEllipsoid(0.126, 0.07, 0.1, 2.6, 32, 20), M.jeans), 'Pelvis', 0, 0.3, 0);

  // ---- head ----
  const skull = new THREE.Mesh(shapedSphere((d, o) => { skullPoint(d, o); }, 96, 72), M.skin);
  put(head, skull, 'Skull', SK.c.x, SK.c.y, SK.c.z);

  const beardGeo = shapedSphere((d, o) => {
    skullPoint(d, o);
    const m = beardMask(o);
    const ya = o.y + SK.c.y;
    let th = 0.012 + 0.053 * smoothstep(0.9, 0.68, ya);
    if (o.z > 0) th += 0.012 * smoothstep(0.735, 0.75, ya) * smoothstep(0.82, 0.79, ya) * smoothstep(0.13, 0.09, Math.abs(o.x));
    const off = -0.008 + 0.02 * smoothstep(0, 0.012, m) + (th - 0.012) * smoothstep(0, 0.07, m);
    o.multiplyScalar(1 + off / o.length());
    return m > -0.03;
  }, 256, 192);
  put(head, new THREE.Mesh(beardGeo, M.beard), 'Beard', SK.c.x, SK.c.y, SK.c.z);

  const capGeo = shapedSphere((d, o) => {
    skullPoint(d, o);
    const m = hairMask(o);
    o.multiplyScalar(1 + (-0.008 + 0.034 * smoothstep(0, 0.022, m)) / o.length());
    return m > -0.03;
  }, 192, 144);
  put(head, new THREE.Mesh(capGeo, M.hair), 'HairCap', SK.c.x, SK.c.y, SK.c.z);
  put(head, new THREE.Mesh(buildHairVolume(), M.hair), 'Hair');

  // nose + ears
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), M.skin);
  nose.scale.set(0.04, 0.052, 0.045);
  put(head, nose, 'Nose', 0, 0.85, faceZ(0, 0.85) + 0.002);
  for (const [s, sx] of [['L', 1], ['R', -1]]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), M.skin);
    ear.scale.set(0.034, 0.058, 0.04);
    put(head, ear, 'Ear' + s, 0.266 * sx, 0.915, -0.045);
    const inner = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), M.skinDark);
    inner.scale.set(0.012, 0.036, 0.022);
    put(head, inner, 'EarInner' + s, 0.293 * sx, 0.915, -0.036);
  }

  // eyes
  const EYE = { x: 0.118, y: 0.92, rx: 0.056, ry: 0.031, rz: 0.021 };
  const eyeSurfaceZ = (gx, gy) => EYE.rz * Math.sqrt(Math.max(0.05, 1 - (gx / EYE.rx) ** 2 - (gy / EYE.ry) ** 2)) + 0.0012;
  const face = { eyeSurfaceZ };
  for (const [s, sx] of [['L', 1], ['R', -1]]) {
    const eye = joint('Eye' + s, head, EYE.x * sx, EYE.y, faceZ(EYE.x, EYE.y) - 0.01);
    const white = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), M.eyeWhite);
    white.scale.set(EYE.rx, EYE.ry, EYE.rz);
    white.name = 'EyeWhite' + s;
    eye.add(white);

    const iris = new THREE.Group();
    iris.name = 'Iris' + s;
    const disc = (r, mat, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(r, 28), mat);
      m.position.set(x, y, z);
      iris.add(m);
    };
    disc(0.019, M.iris);
    disc(0.009, M.pupil, 0, 0, 0.0004);
    disc(0.0032, M.glint, 0.0055, 0.0055, 0.0008);
    iris.position.set(0, 0, eyeSurfaceZ(0, 0));
    eye.add(iris);
    face['iris' + s] = iris;

    // upper eyelid: a dome that rotates down over the eye
    const lidScale = new THREE.Group();
    lidScale.name = 'LidScale' + s;
    lidScale.scale.set(EYE.rx * 1.07, EYE.ry * 1.09, EYE.rz * 1.1);
    const lid = new THREE.Group();
    lid.name = 'Lid' + s;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.skin);
    dome.name = 'LidMesh' + s;
    lid.add(dome);
    lidScale.add(lid);
    eye.add(lidScale);
    face['lid' + s] = lid;

    // eyebrow
    const bx = 0.118, by = 0.992;
    const brow = joint('Brow' + s, head, bx * sx, by, faceZ(bx, by));
    const pts = [[0.036, 0.982], [0.085, 1.0], [0.145, 1.001], [0.202, 0.976]].map(([x, y]) => V((x - bx) * sx, y - by, faceZ(x, y) + 0.005 - faceZ(bx, by)));
    const browMesh = new THREE.Mesh(lockTube(pts, { ref: V(0, 1, 0), rs: 0.017, rn: 0.008, seg: 24, radial: 10, profile: lockProfile(0.85, 0.4) }), M.brow);
    browMesh.name = 'BrowMesh' + s;
    brow.add(browMesh);
    face['brow' + s] = brow;
  }

  // glasses
  const glasses = joint('Glasses', head, 0, 0.912, 0.303);
  const rod = (a, b, r, mat) => {
    const dir = b.clone().sub(a);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, dir.length(), 10), mat);
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(V(0, 1, 0), dir.normalize());
    return m;
  };
  for (const [s, sx] of [['L', 1], ['R', -1]]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.0045, 10, 56), M.frame);
    rim.position.x = 0.127 * sx;
    rim.rotation.y = 0.14 * sx;
    rim.name = 'Rim' + s;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.11, 40), M.lens);
    lens.name = 'Lens' + s;
    lens.castShadow = false;
    lens.userData.noShadow = true;
    rim.add(lens);
    glasses.add(rim);
    const temple = rod(V(0.238 * sx, 0.02, -0.016), V(0.272 * sx, 0.022, -0.345), 0.0038, M.frame);
    temple.name = 'Temple' + s;
    glasses.add(temple);
  }
  const bridge = new THREE.Mesh(new THREE.TorusGeometry(0.019, 0.004, 8, 20, Math.PI), M.gold);
  bridge.position.set(0, 0.012, 0.002);
  bridge.name = 'Bridge';
  glasses.add(bridge);

  // mouth
  const mouth = put(head, buildMouth(M.mouth), 'Mouth');
  face.mouth = mouth;

  // ---- arms ----
  const SH = { x: 0.135, y: 0.575, upper: 0.15, fore: 0.15 };
  const alongX = (geo) => geo.rotateZ(-Math.PI / 2);
  for (const [s, sx] of [['L', 1], ['R', -1]]) {
    const shoulder = joint('Shoulder' + s, torso, SH.x * sx, SH.y, 0);
    const elbow = joint('Elbow' + s, shoulder, (SH.x + SH.upper) * sx, SH.y, 0);
    const wrist = joint('Wrist' + s, elbow, (SH.x + SH.upper + SH.fore) * sx, SH.y, 0);
    const fingers = joint('Fingers' + s, wrist, (SH.x + SH.upper + SH.fore + 0.062) * sx, SH.y, 0);

    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.058, 20, 14), M.shirt);
    put(shoulder, ball, 'ShoulderBall' + s, SH.x * sx, SH.y, 0);
    const sleeveGeo = alongX(new THREE.CylinderGeometry(0.062, 0.057, 0.115, 24, 1, true));
    const sleeve = new THREE.Mesh(sleeveGeo, new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.78, side: THREE.DoubleSide }));
    if (sx < 0) sleeve.rotation.z = Math.PI;
    put(shoulder, sleeve, 'Sleeve' + s, (SH.x + 0.0575) * sx, SH.y, 0);
    const upper = new THREE.Mesh(alongX(new THREE.CylinderGeometry(0.041, 0.041, SH.upper, 18)), M.skin);
    put(shoulder, upper, 'UpperArm' + s, (SH.x + SH.upper / 2) * sx, SH.y, 0);
    put(elbow, new THREE.Mesh(new THREE.SphereGeometry(0.041, 18, 12), M.skin), 'ElbowBall' + s, (SH.x + SH.upper) * sx, SH.y, 0);
    const foreGeo = alongX(new THREE.CylinderGeometry(0.034, 0.041, SH.fore, 18));
    const fore = new THREE.Mesh(foreGeo, M.skin);
    if (sx < 0) fore.rotation.z = Math.PI;
    put(elbow, fore, 'Forearm' + s, (SH.x + SH.upper + SH.fore / 2) * sx, SH.y, 0);

    const wx = SH.x + SH.upper + SH.fore;
    put(wrist, new THREE.Mesh(new THREE.SphereGeometry(0.034, 16, 10), M.skin), 'WristBall' + s, wx * sx, SH.y, 0);
    const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), M.skin);
    palm.scale.set(0.04, 0.019, 0.037);
    put(wrist, palm, 'Palm' + s, (wx + 0.036) * sx, SH.y, 0);
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0105, 0.03, 6, 12), M.skin);
    thumb.rotation.set(Math.PI / 2, 0, -0.75 * sx);
    put(wrist, thumb, 'Thumb' + s, (wx + 0.04) * sx, SH.y - 0.002, 0.04);
    [[-0.026, 0.036], [-0.009, 0.046], [0.009, 0.043], [0.026, 0.034]].forEach(([z, len], i) => {
      const f = new THREE.Mesh(alongX(new THREE.CapsuleGeometry(0.0092, len, 6, 12)), M.skin);
      put(fingers, f, `Finger${s}${i}`, (wx + 0.062 + len / 2) * sx, SH.y, z);
    });
  }

  // ---- legs ----
  const LEG = { x: 0.072, hip: 0.31, knee: 0.205, ankle: 0.09 };
  for (const [s, sx] of [['L', 1], ['R', -1]]) {
    const hip = joint('Hip' + s, hips, LEG.x * sx, LEG.hip, 0);
    const knee = joint('Knee' + s, hip, LEG.x * sx, LEG.knee, 0);
    const ankle = joint('Ankle' + s, knee, LEG.x * sx, LEG.ankle, 0);
    put(hip, new THREE.Mesh(new THREE.SphereGeometry(0.064, 18, 12), M.jeans), 'HipBall' + s, LEG.x * sx, LEG.hip, 0);
    put(hip, new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.061, LEG.hip - LEG.knee, 20), M.jeans), 'Thigh' + s, LEG.x * sx, (LEG.hip + LEG.knee) / 2, 0);
    put(knee, new THREE.Mesh(new THREE.SphereGeometry(0.061, 18, 12), M.jeans), 'KneeBall' + s, LEG.x * sx, LEG.knee, 0);
    put(knee, new THREE.Mesh(new THREE.CylinderGeometry(0.061, 0.066, LEG.knee - 0.075, 20), M.jeans), 'Shin' + s, LEG.x * sx, (LEG.knee + 0.075) / 2, 0);
    const shoe = new THREE.Mesh(superEllipsoid(0.056, 0.042, 0.098, 2.6, 32, 20), M.shoe);
    shoe.rotation.y = 0.16 * sx;
    put(ankle, shoe, 'Shoe' + s, LEG.x * sx, 0.05, 0.036);
    const sole = new THREE.Mesh(superEllipsoid(0.058, 0.012, 0.101, 3, 28, 10), M.sole);
    sole.rotation.y = 0.16 * sx;
    put(ankle, sole, 'Sole' + s, LEG.x * sx, 0.012, 0.036);
  }

  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = !o.userData.noShadow;
      o.receiveShadow = !o.userData.noShadow && o.name !== 'Mouth';
    }
  });

  return { root, joints, face, hipsRest: hips.position.clone() };
}
