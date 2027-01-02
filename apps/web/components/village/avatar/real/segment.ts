/**
 * The realistic villagers start as two complete 3D people (public/characters/*.glb), each one mesh with one
 * picture on it. This file cuts them into skin, hair, top, trousers and shoes by looking at the picture's
 * colours, so that hair and clothes can be swapped between bodies and recoloured.
 */
import * as THREE from "three";
import type { Who } from "./look";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
export const PARTS = ["skin", "hair", "top", "pants", "shoes"] as const;
export type Part = (typeof PARTS)[number];
export interface Src {
  who: Who; geo: THREE.BufferGeometry; mesh: THREE.SkinnedMesh; names: string[]; bindWorld: THREE.Matrix4[]; inv: THREE.Matrix4[];
  tex: THREE.Texture; img: ImageData; tri: Uint8Array; idx: ArrayLike<number>; at: Record<string, THREE.Vector3>; pos: Float32Array; // pos = bind-pose world positions
  rgb: Float32Array;
}
export async function load(who: "man" | "woman"): Promise<Src> {
  const g: any = await new GLTFLoader().loadAsync(`/characters/${who}.glb`);
  let mesh!: THREE.SkinnedMesh; g.scene.updateMatrixWorld(true); g.scene.traverse((o: any) => { if (o.isSkinnedMesh) mesh = o; });
  const geo = mesh.geometry, sk = mesh.skeleton, names = sk.bones.map((b) => b.name);
  const inv = sk.boneInverses.map((m) => m.clone()), bindWorld = inv.map((m) => m.clone().invert());
  const at: Record<string, THREE.Vector3> = {}; names.forEach((n, i) => (at[n] = new THREE.Vector3().setFromMatrixPosition(bindWorld[i])));
  const tex = (mesh.material as any).map as THREE.Texture, im = tex.image as any;
  const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const x = c.getContext("2d")!; x.drawImage(im, 0, 0);
  const img = x.getImageData(0, 0, c.width, c.height);
  const P = geo.attributes.position, pos = new Float32Array(P.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(mesh.bindMatrix); v.toArray(pos, i * 3); }
  const idx = geo.index!.array, nT = idx.length / 3, tri = new Uint8Array(nT), rgb = new Float32Array(nT * 3), UV = geo.attributes.uv, J = geo.attributes.skinIndex, Wt = geo.attributes.skinWeight;
  const bary = [[.34, .33, .33], [.6, .2, .2], [.2, .6, .2], [.2, .2, .6]];
  const bone = (t: number) => { const w: Record<string, number> = {}; for (let k = 0; k < 3; k++) for (let j = 0; j < 4; j++) { const i = idx[t * 3 + k], n = names[J.getComponent(i, j)]; w[n] = (w[n] ?? 0) + Wt.getComponent(i, j) / 3; } return w; };
  for (let t = 0; t < nT; t++) {
    let r = 0, gg = 0, b = 0;
    for (const B of bary) { let u = 0, w = 0; for (let k = 0; k < 3; k++) { u += B[k] * UV.getX(idx[t * 3 + k]); w += B[k] * UV.getY(idx[t * 3 + k]); }
      const px = Math.min(c.width - 1, Math.max(0, Math.floor(u * c.width))), py = Math.min(c.height - 1, Math.max(0, Math.floor(w * c.height))), o = (py * c.width + px) * 4; r += img.data[o] / 4; gg += img.data[o + 1] / 4; b += img.data[o + 2] / 4; }
    rgb[t * 3] = r; rgb[t * 3 + 1] = gg; rgb[t * 3 + 2] = b;
    const w = bone(t), sum = (...n: string[]) => n.reduce((s, k) => s + (w[k] ?? 0), 0), mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), lum = (r + gg + b) / 3, sat = mx ? (mx - mn) / mx : 0;
    let hue = 0; if (mx > mn) { const d = mx - mn; hue = mx === r ? ((gg - b) / d) * 60 : mx === gg ? 120 + ((b - r) / d) * 60 : 240 + ((r - gg) / d) * 60; if (hue < 0) hue += 360; }
    const head = sum("Head", "head_end", "headfront", "neck"), foot = sum("LeftFoot", "LeftToeBase", "LeftToe_end", "RightFoot", "RightToeBase", "RightToe_end");
    const cy = (pos[idx[t * 3] * 3 + 1] + pos[idx[t * 3 + 1] * 3 + 1] + pos[idx[t * 3 + 2] * 3 + 1]) / 3;
    let L: Part;
    if (foot > 0.4 && (sat < 0.25 || lum > 150) && cy < at.LeftFoot.y + 0.05) L = "shoes";
    else if (cy < at.Hips.y + 0.12 && ((hue > 170 && hue < 290) || (foot > 0 && sat < 0.3) ) && sum("LeftHand", "RightHand", "LeftForeArm", "RightForeArm") < 0.3) L = "pants";
    else if (who === "man") L = head > 0.3 && lum < 75 && cy > at.Head.y ? "hair" : hue > 70 && hue < 170 ? "top" : head + sum("Spine") > 0.5 && cy < at.Head.y && sat < 0.22 && lum > 130 ? "top" : "skin";
    else L = lum < 62 && cy > at.Spine01.y ? "hair" : hue > 29 && hue < 70 && sat > 0.35 ? "top" : "skin";
    tri[t] = PARTS.indexOf(L);
  }
  const s: Src = { who, geo, mesh, names, bindWorld, inv, tex, img, tri, idx, at, pos, rgb };
  clean(s); if (who === "woman") fixWeights(s); return s;
}
export function neighbours(s: Src) {
  const key = (i: number) => { const p = s.pos, q = 1e4; return Math.round(p[i * 3] * q) + "," + Math.round(p[i * 3 + 1] * q) + "," + Math.round(p[i * 3 + 2] * q); };
  const id = new Map<string, number>(), weld = new Int32Array(s.pos.length / 3); for (let i = 0; i < weld.length; i++) { const k = key(i); if (!id.has(k)) id.set(k, id.size); weld[i] = id.get(k)!; }
  const e = new Map<string, number[]>(), nT = s.tri.length, nb: number[][] = Array.from({ length: nT }, () => []);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) { const a = weld[s.idx[t * 3 + k]], b = weld[s.idx[t * 3 + (k + 1) % 3]], K = a < b ? a + "_" + b : b + "_" + a; (e.get(K) ?? e.set(K, []).get(K)!).push(t); }
  for (const l of e.values()) for (const a of l) for (const b of l) if (a !== b) nb[a].push(b);
  return { nb, weld, n: id.size };
}
/** The wanted triangles without small loose pieces (an earring that was coloured like hair). */
export function withoutCrumbs(nb: number[][], want: (t: number) => boolean, min: number): (t: number) => boolean {
  const keep = new Uint8Array(nb.length), seen = new Uint8Array(nb.length);
  for (let t = 0; t < nb.length; t++) {
    if (seen[t] || !want(t)) continue;
    const piece = [t]; seen[t] = 1;
    for (let h = 0; h < piece.length; h++) for (const n of nb[piece[h]]) if (!seen[n] && want(n)) { seen[n] = 1; piece.push(n); }
    if (piece.length >= min) for (const q of piece) keep[q] = 1;
  }
  return (t) => keep[t] === 1;
}
export function clean(s: Src) {
  const { nb } = neighbours(s), nT = s.tri.length;
  for (let it = 0; it < 3; it++) { const o = s.tri.slice(); for (let t = 0; t < nT; t++) { const c = [0, 0, 0, 0, 0]; c[o[t]] += 1.2; nb[t].forEach((n) => c[o[n]]++); s.tri[t] = c.indexOf(Math.max(...c)); } }
  for (let pass = 0; pass < 2; pass++) { // swallow small islands
    const seen = new Uint8Array(nT); for (let t = 0; t < nT; t++) if (!seen[t]) { const q = [t], L = s.tri[t], around = [0, 0, 0, 0, 0]; seen[t] = 1; for (let h = 0; h < q.length; h++) for (const n of nb[q[h]]) { if (s.tri[n] === L) { if (!seen[n]) { seen[n] = 1; q.push(n); } } else around[s.tri[n]]++; }
      const m = Math.max(...around); if (m && q.length < (L === 1 ? 250 : 120)) { const to = around.indexOf(m); q.forEach((k) => (s.tri[k] = to)); } } }
}

/** The automatic bones glued parts of the hips and waist to the hands. Give every point only bones that are really near it. */
function fixWeights(s: Src) {
  const { weld, n } = neighbours(s), N = s.pos.length / 3, B = s.names.length, J = s.geo.attributes.skinIndex, W = s.geo.attributes.skinWeight, bi = (x: string) => s.names.indexOf(x), A = s.at;
  const rep = new Int32Array(n).fill(-1); for (let i = 0; i < N; i++) if (rep[weld[i]] < 0) rep[weld[i]] = i;
  const lab: number[] = Array(n).fill(0), cnt = Array.from({ length: n }, () => [0, 0, 0, 0, 0]), nb: Set<number>[] = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < s.tri.length; t++) for (let c = 0; c < 3; c++) { const a = weld[s.idx[t * 3 + c]], b = weld[s.idx[t * 3 + (c + 1) % 3]]; cnt[a][s.tri[t]]++; nb[a].add(b); nb[b].add(a); } cnt.forEach((c, i) => (lab[i] = c.indexOf(Math.max(...c))));
  let w = Array.from({ length: n }, (_, i) => { const o = new Float32Array(B); for (let j = 0; j < 4; j++) o[J.getComponent(rep[i], j)] += W.getComponent(rep[i], j); return o; });
  const seg = (p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) => { const d = b.clone().sub(a), t = THREE.MathUtils.clamp(p.clone().sub(a).dot(d) / d.lengthSq(), 0, 1); return p.distanceTo(a.clone().addScaledVector(d, t)); };
  const spine = ["Hips", "Spine02", "Spine01", "Spine"].map((x) => [bi(x), A[x].y] as const), p = new THREE.Vector3(), touched = new Uint8Array(n);
  const back = (o: Float32Array, y: number, k: number) => { let i = 0; while (i < 2 && y > spine[i + 1][1]) i++; const f = THREE.MathUtils.clamp((y - spine[i][1]) / (spine[i + 1][1] - spine[i][1]), 0, 1); o[spine[i][0]] += k * (1 - f); o[spine[i + 1][0]] += k * f; };
  for (let i = 0; i < n; i++) { if (lab[i] !== 2 && lab[i] !== 3) continue; p.fromArray(s.pos, rep[i] * 3); let k = 0; for (const S of ["Left", "Right"]) { const up = seg(p, A[S + "Arm"], A[S + "ForeArm"]), lo = Math.min(seg(p, A[S + "ForeArm"], A[S + "Hand"]), seg(p, A[S + "Hand"], A[S + "Hand_End"]));
      const drop = (b: string, yes: boolean) => { const q = bi(b); if (w[i][q] && (yes || lab[i] === 3)) { k += w[i][q]; w[i][q] = 0; } }; const body = lab[i] === 2 && p.y < A[S + "Arm"].y - .13 && up > .08 && lo > .08;
      drop(S + "Arm", body); drop(S + "ForeArm", body || lo > .09); drop(S + "Hand", body || lo > .09); drop(S + "Hand_End", true); } if (k) { back(w[i], p.y, k); touched[i] = 1; } }
  const near = touched.slice(); for (let r = 0; r < 3; r++) { const o = near.slice(); for (let i = 0; i < n; i++) if (o[i]) nb[i].forEach((m) => { if (lab[m] === 2 || lab[m] === 3) near[m] = 1; }); }
  for (let it = 0; it < 4; it++) w = w.map((o, i) => { if (!near[i] || lab[i] !== 2) return o; const q = new Float32Array(B); let c = 0; nb[i].forEach((m) => { if (lab[m] === 2) { c++; for (let b = 0; b < B; b++) q[b] += w[m][b]; } }); if (!c) return o; for (let b = 0; b < B; b++) q[b] = .5 * o[b] + .5 * q[b] / c; return q; });
  for (let i = 0; i < N; i++) { const o = w[weld[i]], top = [...o.keys()].sort((a, b) => o[b] - o[a]).slice(0, 4), sum = top.reduce((a, b) => a + o[b], 0) || 1; top.forEach((b, j) => { J.setComponent(i, j, b); W.setComponent(i, j, o[b] / sum); }); }
}
