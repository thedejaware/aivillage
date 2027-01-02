/**
 * Clean surfaces that the bought models do not have: one smooth neck from the chin to the neckline, a sewn
 * collar band on the edge of the clothes, and a rounder head (every triangle becomes four on a curved surface).
 */
import * as THREE from "three";
import type { Src } from "./segment";

const TAU = Math.PI * 2, AROUND = 40;
export interface Ring { /** middle of the neck hole */ cx: number; cz: number; /** distance and height for every step around, 0 = left (+x), a quarter = front (+z) */ r: number[]; y: number[] }

/** Keeps only the slow waves of values around a circle. */
export function smoothAround(v: number[], waves: number): number[] {
  const n = v.length, out = new Array<number>(n).fill(0);
  for (let w = 0; w <= waves; w++) {
    let c = 0, s = 0;
    for (let i = 0; i < n; i++) { const a = (TAU * w * i) / n; c += v[i] * Math.cos(a); s += v[i] * Math.sin(a); }
    const k = (w ? 2 : 1) / n;
    for (let i = 0; i < n; i++) { const a = (TAU * w * i) / n; out[i] += k * (c * Math.cos(a) + s * Math.sin(a)); }
  }
  return out;
}

/** Fills the steps without a value from their neighbours. */
function fill(v: (number | null)[]): number[] {
  const n = v.length;
  return v.map((x, i) => { if (x !== null) return x; let a = 1, b = 1; while (a < n && v[(i - a + n) % n] === null) a++; while (b < n && v[(i + b) % n] === null) b++; const p = v[(i - a + n * 2) % n] ?? 0, q = v[(i + b) % n] ?? p; return (p * b + q * a) / (a + b); });
}

/** The edge between skin and clothes around the neck, below the chin, as a smooth ring. Null when there is none. */
export function neckline(s: Src, nb: number[][], chinY: number): Ring | null {
  const pts: THREE.Vector3[] = [], v = (i: number) => new THREE.Vector3().fromArray(s.pos, i * 3);
  for (let t = 0; t < s.tri.length; t++) {
    if (s.tri[t] !== 2 || !nb[t].some((m) => s.tri[m] === 0)) continue;
    const c = v(s.idx[t * 3]).add(v(s.idx[t * 3 + 1])).add(v(s.idx[t * 3 + 2])).multiplyScalar(1 / 3);
    if (c.y > chinY - .17 && c.y < chinY - .025 && Math.abs(c.x) < .125) pts.push(c);
  }
  if (pts.length < 12) return null;
  const cz = (Math.min(...pts.map((p) => p.z)) + Math.max(...pts.map((p) => p.z))) / 2, bins: THREE.Vector3[][] = Array.from({ length: AROUND }, () => []);
  for (const p of pts) bins[((Math.round((Math.atan2(p.z - cz, p.x) / TAU) * AROUND) % AROUND) + AROUND) % AROUND].push(p);
  const mid = (f: (p: THREE.Vector3) => number) => fill(bins.map((b) => (b.length ? b.map(f).sort((a, c) => a - c)[b.length >> 1] : null)));
  return { cx: 0, cz, r: smoothAround(mid((p) => Math.hypot(p.x, p.z - cz)), 4), y: smoothAround(mid((p) => p.y), 3) };
}

/**
 * Width and depth of the bare neck of a head, at its thinnest place. A collar can hide the back of the neck at that
 * height: then the back is measured higher up, where skin shows again.
 */
export function neckSize(s: Src, chinY: number): { x: number; z: number; cz: number } {
  const at = (y: number) => {
    let x = 0, lo = 9, hi = -9;
    for (let t = 0; t < s.tri.length; t++) if (s.tri[t] === 0) for (let c = 0; c < 3; c++) { const i = s.idx[t * 3 + c] * 3; if (Math.abs(s.pos[i]) < .065 && Math.abs(s.pos[i + 1] - y) < .016) { x = Math.max(x, Math.abs(s.pos[i])); lo = Math.min(lo, s.pos[i + 2]); hi = Math.max(hi, s.pos[i + 2]); } }
    return { x, lo, hi };
  };
  const { x, lo, hi } = at(chinY - .058), thin = .07; let back = lo;
  for (let up = .01; hi - back < thin && up < .07; up += .01) back = Math.min(back, at(chinY - .058 + up).lo);
  back = Math.min(back, hi - thin);
  if (hi - back > .104) back = hi - .104; // not the back of the skull
  return { x: Math.max(x, .049), z: (hi - back) / 2, cz: (hi + back) / 2 };
}

/** A closed tube surface from rings of points (from low to high), with bones by height: 3 = upper back, 4 = neck, 5 = head. */
function loft(rings: THREE.Vector3[][], bones: (y: number) => [number, number, number]): THREE.BufferGeometry {
  const n = rings[0].length, pos: number[] = [], J: number[] = [], W: number[] = [], ix: number[] = [];
  rings.forEach((r) => r.forEach((p) => { pos.push(p.x, p.y, p.z); const [a, b, w] = bones(p.y); J.push(a, b, 0, 0); W.push(1 - w, w, 0, 0); }));
  for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < n; i++) { const a = k * n + i, b = k * n + ((i + 1) % n), c = a + n, d = b + n; ix.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(J, 4)); g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(W, 4)); g.setIndex(ix); g.computeVertexNormals();
  return g;
}

/**
 * The neck of a body: thin under the chin, wider toward the shoulders, ending just under the neckline.
 * `ring` is the neckline on this body, or null when a collar or a hood hides the end.
 */
export function neckSurface(at: Record<string, THREE.Vector3>, size: { x: number; z: number; cz: number }, chinY: number, ring: Ring | null): THREE.BufferGeometry {
  const rings: THREE.Vector3[][] = [], top = chinY + .034, mid = at.neck.y + .024, K = 16, pad = 1.03;
  for (let k = 0; k <= K; k++) {
    const u = k / K, row: THREE.Vector3[] = [];
    for (let i = 0; i < AROUND; i++) {
      const a = (TAU * i) / AROUND, c = Math.cos(a), s = Math.sin(a), e = { x: size.x * pad, z: size.z * pad };
      const end = ring ? new THREE.Vector3(ring.cx + c * (ring.r[i] + .006), ring.y[i] - .004, ring.cz + s * (ring.r[i] + .006)) : new THREE.Vector3(c * e.x * 1.16, at.neck.y - .03, size.cz + s * e.z * 1.16);
      if (u < .68) { // from the neckline up to the thin place: a soft curve, steep at the neck
        const t = u / .68, out = (1 - t) ** 1.7, y = end.y + (mid - end.y) * (1 - (1 - t) ** 1.25);
        row.push(new THREE.Vector3(c * e.x + (end.x - c * e.x) * out, y, size.cz + s * e.z + (end.z - size.cz - s * e.z) * out));
      } else { const t = (u - .68) / .32, f = 1 + .03 * t - .16 * t * t * t; row.push(new THREE.Vector3(c * e.x * f, mid + (top + .05 * Math.max(0, -s) ** .45 - mid) * t, size.cz + s * e.z * f + .006 * t)); }
    }
    rings.push(row);
  }
  rings.push(rings[K].map((v) => new THREE.Vector3(v.x * .01, v.y + .004, size.cz + .006 + (v.z - size.cz - .006) * .01))); // a lid: no sky between the head and the neck
  const lo = at.Spine.y, hi = at.neck.y;
  return loft(rings, (y) => (y < hi + .02 ? [3, 4, THREE.MathUtils.smoothstep(y, lo, hi + .02)] : [4, 5, .75 * THREE.MathUtils.smoothstep(y, hi + .02, top)]));
}

/** The bare skull: middle and radii; the lower half is longer. */
export interface Skull { c: THREE.Vector3; r: THREE.Vector3 }
const depth = (v: THREE.Vector3, s: Skull) => Math.hypot((v.x - s.c.x) / s.r.x, (v.y - s.c.y) / (s.r.y * (v.y < s.c.y ? 1.35 : 1)), (v.z - s.c.z) / s.r.z);
/** Moves a point of the head just below the skull (amount 0..1): a cut-off hair edge disappears there. */
export function underSkull(v: THREE.Vector3, s: Skull, amount: number): THREE.Vector3 {
  if (amount <= 0) return v;
  const deep = depth(v, s);
  return deep < .01 ? v : v.sub(s.c).multiplyScalar(1 + (.985 / deep - 1) * amount).add(s.c);
}
/** Moves a point that is outside the neck into it (amount 0..1): the jaw runs into the neck without an edge. */
export function intoNeck(v: THREE.Vector3, thin: { x: number; z: number; cz: number }, amount: number): THREE.Vector3 {
  const far = Math.hypot(v.x / thin.x, (v.z - thin.cz) / thin.z);
  if (amount <= 0 || far <= .84) return v;
  const k = 1 + (.84 / far - 1) * amount; v.x *= k; v.z = thin.cz + (v.z - thin.cz) * k; return v;
}

/** A flat sewn band on the edge of the neck hole. */
export function collarBand(at: Record<string, THREE.Vector3>, ring: Ring, wide = .0165): THREE.BufferGeometry {
  const rings: THREE.Vector3[][] = [], M = 10;
  for (let m = 0; m <= M; m++) {
    const q = (TAU * m) / M, row: THREE.Vector3[] = [];
    for (let i = 0; i < AROUND; i++) { const a = (TAU * i) / AROUND, r = ring.r[i] + .0035 + Math.cos(q) * .0042 - Math.sin(q) * wide * .28, y = ring.y[i] + .0015 + Math.sin(q) * wide * .5; row.push(new THREE.Vector3(ring.cx + Math.cos(a) * r, y, ring.cz + Math.sin(a) * r)); }
    rings.push(row);
  }
  return loft(rings, (y) => [3, 4, .5 * THREE.MathUtils.smoothstep(y, at.Spine.y, at.neck.y + .03)]);
}

/** Every triangle becomes four; the new points lie on a curved surface, so that a cheek or a jaw has no corners. Farther out than `ears` nothing bends. */
export function rounder(g: THREE.BufferGeometry, ears = Infinity, bend = .8): THREE.BufferGeometry {
  const P = g.attributes.position, N = g.attributes.normal, names = Object.keys(g.attributes), old = g.index!.array, data: Record<string, number[]> = {}; for (const k of names) data[k] = Array.from(g.attributes[k].array as ArrayLike<number>);
  const mids = new Map<number, number>(), ix: number[] = []; let n = P.count; const a = new THREE.Vector3(), b = new THREE.Vector3(), na = new THREE.Vector3(), nb = new THREE.Vector3(), m = new THREE.Vector3(), q = new THREE.Vector3();
  const half = (i: number, j: number) => {
    const key = Math.min(i, j) * P.count + Math.max(i, j), have = mids.get(key); if (have !== undefined) return have;
    a.fromBufferAttribute(P, i); b.fromBufferAttribute(P, j); na.fromBufferAttribute(N, i); nb.fromBufferAttribute(N, j); m.copy(a).add(b).multiplyScalar(.5);
    q.copy(m).addScaledVector(na, -m.clone().sub(a).dot(na)).add(m).addScaledVector(nb, -m.clone().sub(b).dot(nb)).multiplyScalar(.5); m.lerp(q, bend * THREE.MathUtils.smoothstep(na.dot(nb), .25, .75) * (1 - THREE.MathUtils.smoothstep(Math.abs(m.x), ears, ears + .008))); /* ears keep their form */ na.add(nb).normalize();
    for (const k of names) { const A = g.attributes[k], S = A.itemSize, o = data[k];
      if (k === "position") o.push(m.x, m.y, m.z); else if (k === "normal") o.push(na.x, na.y, na.z);
      else if (k === "skinIndex") { const w = new Map<number, number>(); for (const v of [i, j]) for (let c = 0; c < 4; c++) { const id = A.getComponent(v, c); w.set(id, (w.get(id) ?? 0) + g.attributes.skinWeight.getComponent(v, c) / 2); } const top = [...w].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 4), sum = top.reduce((s, x) => s + x[1], 0) || 1; for (let c = 0; c < 4; c++) { o.push(top[c]?.[0] ?? 0); data.skinWeight.push((top[c]?.[1] ?? 0) / sum); } }
      else if (k !== "skinWeight") for (let c = 0; c < S; c++) o.push((A.getComponent(i, c) + A.getComponent(j, c)) / 2); }
    mids.set(key, n); return n++;
  };
  for (let t = 0; t < old.length; t += 3) { const [x, y, z] = [old[t], old[t + 1], old[t + 2]], p = half(x, y), r = half(y, z), s = half(z, x); ix.push(x, p, s, p, y, r, s, r, z, p, r, s); }
  const o = new THREE.BufferGeometry(); for (const k of names) { const A = g.attributes[k], T = A.array.constructor as new (v: number[]) => THREE.TypedArray; o.setAttribute(k, new THREE.BufferAttribute(new T(data[k]), A.itemSize, A.normalized)); } o.setIndex(ix); return o;
}
