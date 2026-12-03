import * as THREE from 'three';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Piecewise-linear lookup through [[x, y], ...] knots (x ascending). */
export function pl(knots, x) {
  if (x <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    if (x <= knots[i][0]) {
      const [x0, y0] = knots[i - 1];
      const [x1, y1] = knots[i];
      return lerp(y0, y1, (x - x0) / (x1 - x0));
    }
  }
  return knots[knots.length - 1][1];
}

/** Rounded-box signed distance in 2D (negative inside). */
export function sdBox(x, y, cx, cy, hx, hy, r) {
  const dx = Math.abs(x - cx) - hx + r;
  const dy = Math.abs(y - cy) - hy + r;
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - r;
}

/** Point where a ray from the origin along `dir` meets |x/rx|^p + |y/ry|^p + |z/rz|^p = 1. */
export function superPoint(dir, r, p, out) {
  const s =
    Math.pow(Math.abs(dir.x / r.x), p) +
    Math.pow(Math.abs(dir.y / r.y), p) +
    Math.pow(Math.abs(dir.z / r.z), p);
  return out.copy(dir).multiplyScalar(Math.pow(s, -1 / p));
}

/** Flip triangle winding if the surface is inside-out (signed volume test). */
export function orientOutward(geo) {
  const p = geo.attributes.position.array;
  const idx = geo.index.array;
  let vol = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    vol +=
      p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
      p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  if (vol < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
  }
  return geo;
}

/**
 * Sphere-topology mesh whose surface is given by fn(dir, out). The UV seam sits
 * at the back (-z). fn may return false to mark a vertex hidden; quads whose
 * four corners are all hidden are dropped.
 */
export function shapedSphere(fn, wSeg = 64, hSeg = 48) {
  const cols = wSeg + 1;
  const count = cols * (hSeg + 1);
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const vis = new Uint8Array(count);
  const d = new THREE.Vector3();
  const o = new THREE.Vector3();
  let k = 0;
  for (let iy = 0; iy <= hSeg; iy++) {
    const th = (iy / hSeg) * Math.PI;
    for (let ix = 0; ix <= wSeg; ix++) {
      const ph = (ix / wSeg) * Math.PI * 2;
      d.set(-Math.sin(ph) * Math.sin(th), Math.cos(th), -Math.cos(ph) * Math.sin(th));
      vis[k] = fn(d, o) === false ? 0 : 1;
      pos[k * 3] = o.x; pos[k * 3 + 1] = o.y; pos[k * 3 + 2] = o.z;
      uv[k * 2] = ix / wSeg; uv[k * 2 + 1] = 1 - iy / hSeg;
      k++;
    }
  }
  const idx = [];
  for (let iy = 0; iy < hSeg; iy++) {
    for (let ix = 0; ix < wSeg; ix++) {
      const a = iy * cols + ix, b = a + 1, c = a + cols, e = c + 1;
      if (!(vis[a] | vis[b] | vis[c] | vis[e])) continue;
      if (iy > 0) idx.push(a, c, b);
      if (iy < hSeg - 1) idx.push(b, c, e);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  orientOutward(geo);
  geo.computeVertexNormals();
  // weld normals across the seam and at the poles
  const n = geo.attributes.normal.array;
  const v = new THREE.Vector3();
  for (let iy = 0; iy <= hSeg; iy++) {
    const a = iy * cols * 3, b = (iy * cols + wSeg) * 3;
    v.set(n[a] + n[b], n[a + 1] + n[b + 1], n[a + 2] + n[b + 2]).normalize();
    n[a] = n[b] = v.x; n[a + 1] = n[b + 1] = v.y; n[a + 2] = n[b + 2] = v.z;
  }
  for (const iy of [0, hSeg]) {
    v.set(0, 0, 0);
    for (let ix = 0; ix <= wSeg; ix++) {
      const a = (iy * cols + ix) * 3;
      v.x += n[a]; v.y += n[a + 1]; v.z += n[a + 2];
    }
    v.normalize();
    for (let ix = 0; ix <= wSeg; ix++) {
      const a = (iy * cols + ix) * 3;
      n[a] = v.x; n[a + 1] = v.y; n[a + 2] = v.z;
    }
  }
  return geo;
}

/** Ellipsoid / rounded box helper. p = 2 is an ellipsoid, larger p is boxier. */
export function superEllipsoid(rx, ry, rz, p = 2, wSeg = 40, hSeg = 28) {
  const r = new THREE.Vector3(rx, ry, rz);
  return shapedSphere((d, o) => { superPoint(d, r, p, o); }, wSeg, hSeg);
}

/**
 * Tube with an elliptical cross-section swept along a Catmull-Rom curve.
 * `ref` fixes the cross-section orientation (rs is measured along it, rn across),
 * `profile(t)` scales the radius along the length.
 */
export function lockTube(pts, { ref = new THREE.Vector3(1, 0, 0), rs = 0.04, rn = 0.04, seg = 40, radial = 12, profile } = {}) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const pos = [];
  const idx = [];
  const P = new THREE.Vector3(), T = new THREE.Vector3(), S = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    curve.getPoint(t, P);
    curve.getTangent(t, T);
    S.copy(ref).addScaledVector(T, -ref.dot(T)).normalize();
    N.crossVectors(T, S).normalize();
    const k = profile ? profile(t) : 1;
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const cs = Math.cos(a) * rs * k, sn = Math.sin(a) * rn * k;
      pos.push(P.x + S.x * cs + N.x * sn, P.y + S.y * cs + N.y * sn, P.z + S.z * cs + N.z * sn);
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j, b = i * radial + ((j + 1) % radial), c = a + radial, e = b + radial;
      idx.push(a, b, c, b, e, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  orientOutward(geo);
  geo.computeVertexNormals();
  return geo;
}

/** Radius profile with rounded tips and a tapered tail. */
export const lockProfile = (startScale = 0.5, endScale = 0.35) => (t) => {
  const tip = (x) => Math.sqrt(Math.max(0, 1 - Math.pow(1 - clamp(x), 2)));
  const body = lerp(startScale, 1, smoothstep(0, 0.18, t)) * lerp(1, endScale, smoothstep(0.55, 1, t));
  return Math.max(0.02, body * tip(t / 0.04) * tip((1 - t) / 0.04));
};
