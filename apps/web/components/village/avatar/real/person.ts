/**
 * A realistic villager put together from parts: a body (man or woman), a hair style, clothes and colours.
 * The joints follow exactly the same movements as the old avatar (pose.ts), so every animation works for everybody.
 */
import * as THREE from "three";
import { load, neighbours, withoutCrumbs, PARTS, type Src, type Part } from "./segment";
import { BIKE, PoseBlender, bikeCrank, hipHeight, faceFor, type Rig } from "../pose";
import { BIKE_BAR, BIKE_BIG, BIKE_SEAT_TOP, UNIT, kneeForFloor } from "./fit";
import { FILM_BODY, MEASURED_ON, isFilm, isOutfit, type Body, type HairCut, type Outfit, type RealLook, type Who } from "./look";
import type { AvatarPose } from "../types";
import { loadOutfit } from "./tpose";
import { BEARD_LAYERS, BEARD_PLACE, SKULL_VERTEX, SPOTS, spotsOf, FACE_PIXEL, FACE_VERTEX, MOUTH_MOOD, faceUniforms, type FaceUniforms } from "./face";
import { fillHole, insideHole, intoNeck, underSkull, type Skull, collarBand, neckSize, neckline, rounder, type Ring } from "./neck";
import { filmHair, filmMaterial, filmUniforms, loadFilm, type FilmSrc, type FilmUniforms } from "./film";
import { bendArm, handTurn, reachFor, rollToHand, type Reach } from "./reach";
export type Look = RealLook;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const CHILD: Record<string, string> = { Hips: "Spine02", Spine02: "Spine01", Spine01: "Spine", Spine: "neck", neck: "Head", Head: "head_end", LeftShoulder: "LeftArm", LeftArm: "LeftForeArm", LeftForeArm: "LeftHand", LeftHand: "LeftHand_End", RightShoulder: "RightArm", RightArm: "RightForeArm", RightForeArm: "RightHand", RightHand: "RightHand_End", LeftUpLeg: "LeftLeg", LeftLeg: "LeftFoot", LeftFoot: "LeftToeBase", RightUpLeg: "RightLeg", RightLeg: "RightFoot", RightFoot: "RightToeBase" };
const PARENT: Record<string, string> = { Spine02: "Hips", Spine01: "Spine02", Spine: "Spine01", neck: "Spine", Head: "neck", head_end: "Head", headfront: "Head", LeftShoulder: "Spine", LeftArm: "LeftShoulder", LeftForeArm: "LeftArm", LeftHand: "LeftForeArm", LeftHand_End: "LeftHand", RightShoulder: "Spine", RightArm: "RightShoulder", RightForeArm: "RightArm", RightHand: "RightForeArm", RightHand_End: "RightHand", LeftUpLeg: "Hips", LeftLeg: "LeftUpLeg", LeftFoot: "LeftLeg", LeftToeBase: "LeftFoot", LeftToe_end: "LeftToeBase", RightUpLeg: "Hips", RightLeg: "RightUpLeg", RightFoot: "RightLeg", RightToeBase: "RightFoot", RightToe_end: "RightToeBase" };
export const ORDER = ["Hips", "Spine02", "Spine01", "Spine", "neck", "Head", "head_end", "headfront", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "LeftHand_End", "RightShoulder", "RightArm", "RightForeArm", "RightHand", "RightHand_End", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "LeftToe_end", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase", "RightToe_end"];
export interface Kit { src: Record<Who, Src>; nb: Record<Who, ReturnType<typeof neighbours>>; head: Record<Who, HeadM>; cache: Map<string, THREE.BufferGeometry> }
interface HeadM { ear: THREE.Vector3; w: number; nose: number; top: number; back: number; front: THREE.Vector3; n: THREE.Vector3; /** between the ears, at the height of the eyes */ mid: THREE.Vector3; /** the bare skull: top, forehead, back */ skull: [number, number, number] }
const kit: Kit = { src: {} as Kit["src"], nb: {} as Kit["nb"], head: {} as Kit["head"], cache: new Map() };
const loading = new Map<Who, Promise<void>>();
/** Loads and cuts one model, once; every twin shares it. */
function need(w: Who): Promise<void> {
  let p = loading.get(w);
  if (!p) {
    p = (isFilm(w) ? need(FILM_BODY[w]).then((): Promise<Src> => loadFilm(w, kit.src[FILM_BODY[w]], ORDER)) : isOutfit(w) ? need(MEASURED_ON[w]).then(() => loadOutfit(w, kit.src[MEASURED_ON[w]], ORDER)) : load(w)).then((s) => { if (isOutfit(w) || isFilm(w)) keepFace(s, w); kit.src[w] = s; kit.nb[w] = neighbours(s); kit.head[w] = headM(s, w); });
    loading.set(w, p); p.catch(() => loading.delete(w));
  }
  return p;
}
/** The shared models, after the ones in `who` have arrived. */
export async function loadKit(who: Who[]): Promise<Kit> { await Promise.all(who.map(need)); return kit; }
/** The shared models if everything in `who` is there already. */
export const readyKit = (who: Who[]): Kit | null => (who.every((w) => kit.head[w]) ? kit : null);
/** Dark eyes and brows look like hair to the cutter: inside the face everything is face. */
function keepFace(s: Src, w: Who) {
  const S = SPOTS[w], x0 = S.l[0] - S.l[2] - .007, x1 = S.r[0] + S.r[2] + .007, y0 = S.head[1] + .004, y1 = Math.max(S.bl[1], S.br[1]) + .01; let front = -9;
  for (let i = 0; i < s.pos.length; i += 3) if (Math.abs(s.pos[i]) < .02 && Math.abs(s.pos[i + 1] - S.head[2]) < .02) front = Math.max(front, s.pos[i + 2]);
  for (let t = 0; t < s.tri.length; t++) { const m = [0, 1, 2].map((c) => (s.pos[s.idx[t * 3] * 3 + c] + s.pos[s.idx[t * 3 + 1] * 3 + c] + s.pos[s.idx[t * 3 + 2] * 3 + c]) / 3); if (m[0] > x0 && m[0] < x1 && m[1] > y0 && m[1] < y1 && m[2] > front - .08) s.tri[t] = 0; }
}
function headM(s: Src, who: Who): HeadM {
  const H = s.at.Head; let l = V(-9), r = V(9), nose = V(0, 0, -9), fr = V(0, -9, 0), top = -9, back = 9; const v = V();
  for (let t = 0; t < s.tri.length; t++) for (let k = 0; k < 3; k++) { v.fromArray(s.pos, s.idx[t * 3 + k] * 3); if (v.y < H.y - 0.01) continue;
    if (s.tri[t] === 0 && v.y < H.y + .2) { if (v.x > l.x) l = v.clone(); if (v.x < r.x) r = v.clone(); if (v.z > nose.z) nose = v.clone(); if (Math.abs(v.x) < .03 && v.y > fr.y) fr = v.clone(); }
    if (s.tri[t] === 1) { top = Math.max(top, v.y); if (v.y > H.y + .05) back = Math.min(back, v.z); } }
  const ear = l.clone().add(r).multiplyScalar(.5); return { ear, w: l.x - r.x, nose: nose.z - ear.z, top, back, front: fr, n: nose, mid: V(ear.x, (SPOTS[who].l[1] + SPOTS[who].r[1]) / 2, nose.z - .148), skull: who === "man" ? [top - .034, fr.z - .008, back + .034] : who === "woman" ? [top - .026, fr.z - .008, back + .026] : [(SPOTS[who].l[1] + SPOTS[who].r[1]) / 2 + .121, nose.z - .044, nose.z - .228] };
}
/** Triangles of one part, grown by one ring so the shader can cut the edge by colour. */
function pick(k: Kit, w: Who, want: (t: number) => boolean, grow: boolean) { const s = k.src[w], on = new Uint8Array(s.tri.length); for (let t = 0; t < on.length; t++) if (want(t)) { on[t] = 1; if (grow) k.nb[w].nb[t].forEach((n) => (on[n] = on[n] || 2)); } const o: number[] = []; on.forEach((v, t) => v && o.push(t)); return o; }
type Warp = (v: THREE.Vector3, bones: number[], w: number[]) => void;
function build(k: Kit, w: Who, tris: number[], warp: Warp | null, rigidHead = false): THREE.BufferGeometry {
  const s = k.src[w], map = new Map<number, number>(), pos: number[] = [], uv: number[] = [], J: number[] = [], W: number[] = [], ix: number[] = [], wl: number[] = [];
  const sJ = s.geo.attributes.skinIndex, sW = s.geo.attributes.skinWeight, sUV = s.geo.attributes.uv, v = V();
  for (const t of tris) for (let c = 0; c < 3; c++) { const i = s.idx[t * 3 + c]; let n = map.get(i); if (n === undefined) { n = map.size; map.set(i, n); const b: number[] = [], ww: number[] = []; for (let j = 0; j < 4; j++) { b.push(ORDER.indexOf(s.names[sJ.getComponent(i, j)])); ww.push(sW.getComponent(i, j)); }
      const sum = ww.reduce((a, x) => a + x, 0) || 1; ww.forEach((_, j) => (ww[j] /= sum)); v.fromArray(s.pos, i * 3); warp?.(v, b, ww); pos.push(v.x, v.y, v.z); uv.push(sUV.getX(i), sUV.getY(i)); if (rigidHead) { b[0] = 5; b[1] = b[2] = b[3] = 0; ww[0] = 1; ww[1] = ww[2] = ww[3] = 0; } J.push(...b); W.push(...ww); wl.push(k.nb[w].weld[i]); } ix.push(n); }
  const near = new Uint8Array(s.tri.length); { let fr: number[] = []; s.tri.forEach((t, i) => t === 1 && fr.push(i)); for (let r = 0; r < 3; r++) { const nx: number[] = []; for (const t of fr) for (const n of k.nb[w].nb[t]) if (!near[n] && s.tri[n] !== 1) { near[n] = 1; nx.push(n); } fr = nx; } }
  const ed = new Float32Array(map.size); for (const t of tris) if (near[t]) for (let c = 0; c < 3; c++) ed[map.get(s.idx[t * 3 + c])!] = 1;
  const g = new THREE.BufferGeometry(); g.setAttribute("aEdge", new THREE.BufferAttribute(ed, 1)); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(J, 4)); g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(W, 4)); g.setIndex(ix);
  // smooth normals across texture seams
  const N = new Map<number, THREE.Vector3>(), a = V(), b = V(), c = V(); for (let i = 0; i < ix.length; i += 3) { a.fromArray(pos, ix[i] * 3); b.fromArray(pos, ix[i + 1] * 3); c.fromArray(pos, ix[i + 2] * 3); const n = b.sub(a).cross(c.sub(a)); for (let q = 0; q < 3; q++) { const id = wl[ix[i + q]]; (N.get(id) ?? N.set(id, V()).get(id)!).add(n); } }
  const T = s.geo.attributes.tangent, fine = s.geo.attributes.normal; if (T) { const t4 = new Float32Array(map.size * 4), n3 = new Float32Array(map.size * 3); map.forEach((n, i) => { n3.set([fine.getX(i), fine.getY(i), fine.getZ(i)], n * 3); t4.set([T.getX(i), T.getY(i), T.getZ(i), T.getW(i)], n * 4); }); g.setAttribute("normal", new THREE.BufferAttribute(n3, 3)); g.setAttribute("tangent", new THREE.BufferAttribute(t4, 4)); return g; } // its surface picture belongs to these
  const nn: number[] = []; wl.forEach((id) => { const n = N.get(id)!.clone().normalize(); nn.push(n.x, n.y, n.z); }); g.setAttribute("normal", new THREE.Float32BufferAttribute(nn, 3)); return g;
}
/** Re-fit a part from one skeleton to the other: every bone carries its skin to the same bone of the other body. */
function refit(k: Kit, from: Who, to: Who): Warp {
  const A = k.src[from].at, B = k.src[to].at; const sh = (B.LeftArm.x - B.RightArm.x) / (A.LeftArm.x - A.RightArm.x);
  const M = ORDER.map((n) => { const c = CHILD[n], m = new THREE.Matrix4(); const root = CHILD[n] ? n : PARENT[n]; const cc = CHILD[root]; if (!cc) return m.makeTranslation(B[n].x - A[n].x, B[n].y - A[n].y, B[n].z - A[n].z);
    const da = A[cc].clone().sub(A[root]), db = B[cc].clone().sub(B[root]), L = db.length() / da.length(); da.normalize(); db.normalize();
    const torso = /Hips|Spine|neck|Head/.test(root), sx = /Hips|Spine02/.test(root) ? (to === "woman" ? .98 : 1.06) : /Spine01/.test(root) ? (sh + 1) / 2 : /Spine|neck/.test(root) ? sh : 1;
    const sz = /Hips|Spine02/.test(root) ? (to === "woman" ? .97 : 1.08) : to === "woman" ? .9 : 1.1;
    const S = torso ? new THREE.Matrix4().makeScale(sx, L, sz) : (() => { const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), da), R = new THREE.Matrix4().makeRotationFromQuaternion(q), x = to === "woman" ? .84 : 1.14; return R.clone().multiply(new THREE.Matrix4().makeScale(x, L, x)).multiply(R.clone().invert()); })();
    const R = torso ? new THREE.Matrix4() : new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(da, db));
    return m.makeTranslation(B[root].x, B[root].y, B[root].z).multiply(R).multiply(S).multiply(new THREE.Matrix4().makeTranslation(-A[root].x, -A[root].y, -A[root].z)); });
  const NS = 14, TA = slices(k, from, NS), TB = slices(k, to, NS), PB = slices(k, to, NS, true), kz = to === "woman" ? .9 : 1.06;
  const o = V(), p = V(); return (v, b, w) => { const h0 = (v.y - (A.Hips.y - .1)) / (A.neck.y - A.Hips.y + .1), z0 = v.z; o.set(0, 0, 0); for (let j = 0; j < 4; j++) if (w[j]) o.addScaledVector(p.copy(v).applyMatrix4(M[b[j]]), w[j]); v.copy(o);
    const top = B.Spine02.y + .02, t = THREE.MathUtils.clamp((top - v.y) / .16, 0, 1); let torso = 0; for (let j = 0; j < 4; j++) if (b[j] < 6 || b[j] === 18 || b[j] === 23) torso += w[j];
    { const f = THREE.MathUtils.clamp(h0, 0, .999) * (NS - 1), i = Math.floor(f), u = f - i, L = (T: number[][], c: number) => THREE.MathUtils.lerp(T[i][c], T[Math.min(NS - 1, i + 1)][c], u); const hem = 1 - THREE.MathUtils.smoothstep(h0, .1, .3), cA = L(TA, 0), hA = L(TA, 1); const cB = THREE.MathUtils.lerp(L(TB, 0), PB[1][0], hem * .7), hB = THREE.MathUtils.lerp(hA * kz, Math.max(hA * kz, PB[1][1] + .016), hem); const k2 = THREE.MathUtils.smoothstep(torso + w.reduce((q, x, j) => q + (/Shoulder/.test(ORDER[b[j]]) ? x : 0), 0), .35, .9); v.z = THREE.MathUtils.lerp(v.z, cB + (z0 - cA) / hA * hB, k2); }
    if (t > 0 && torso > .6) { const e = t * t * (3 - 2 * t), cz = B.Hips.z; v.y -= e * (to === "man" ? .05 : .012); v.x *= 1 + e * (to === "man" ? .1 : .03); v.z = cz + (v.z - cz) * (1 + e * (to === "man" ? .12 : .04)); } };
}
/** Middle and half depth of the torso clothes (or the trousers) at each height. */
function slices(k: Kit, w: Who, n: number, pants = false) { const s = k.src[w], A = s.at, lo: number[] = Array(n).fill(9), hi: number[] = Array(n).fill(-9), v = V(), part = pants ? 3 : 2, y0 = A.Hips.y - .1, H = A.neck.y - y0;
  for (let t = 0; t < s.tri.length; t++) if (s.tri[t] === part) for (let c = 0; c < 3; c++) { v.fromArray(s.pos, s.idx[t * 3 + c] * 3); if (Math.abs(v.x - A.Hips.x) > .1) continue; const i = Math.round(((v.y - y0) / H) * (n - 1)); if (i < 0 || i >= n) continue; lo[i] = Math.min(lo[i], v.z); hi[i] = Math.max(hi[i], v.z); }
  if (pants) { for (let i = 1; i < n; i++) if (hi[i] < -8) { lo[i] = lo[i - 1]; hi[i] = hi[i - 1]; } if (hi[0] < -8) { lo[0] = lo[1]; hi[0] = hi[1]; } lo[1] = Math.min(lo[0], lo[1]); hi[1] = Math.max(hi[0], hi[1]); }
  for (let i = n - 2; i >= 0; i--) if (hi[i] < -8) { lo[i] = lo[i + 1]; hi[i] = hi[i + 1]; } for (let i = 1; i < n; i++) if (hi[i] < -8) { lo[i] = lo[i - 1]; hi[i] = hi[i - 1]; }
  if (w === "woman" && !pants) for (let i = Math.floor(n * .55); i < n; i++) lo[i] = Math.max(lo[i], lo[Math.floor(n * .5)] - .005); // the long hair hides her upper back
  if (!pants) { const b = Math.ceil(n * .24); for (let i = 0; i < b; i++) { lo[i] = lo[b]; hi[i] = hi[b]; } }
  const T = lo.map((l, i) => [(l + hi[i]) / 2, (hi[i] - l) / 2]); return T.map((q, i) => [0, 1].map((c) => (T[Math.max(0, i - 1)][c] + 2 * q[c] + T[Math.min(n - 1, i + 1)][c]) / 4)); }
/** Puts the hair of one head on another: same eyes, same width and depth of the skull. */
const hairFit = (k: Kit, from: Who, to: Who): Warp => { const a = k.head[from], b = k.head[to], [at, af, ab] = a.skull, [bt, bf, bb] = b.skull, sx = (b.w / a.w) * 1.045, sy = THREE.MathUtils.clamp((bt - b.mid.y) / (at - a.mid.y), .9, 1.15) * 1.02, sz = ((bf - bb) / (af - ab)) * 1.02; return (v) => v.set((v.x - a.mid.x) * sx + b.mid.x, (v.y - a.mid.y) * sy + b.mid.y, (v.z - (af + ab) / 2) * sz + (bf + bb) / 2); };
/** the ears begin this far from the middle (metres) */
const EARS = .078;
const rings = new Map<string, Ring>();
function geom(k: Kit, key: string, make: () => THREE.BufferGeometry) { let g = k.cache.get(key); if (!g) k.cache.set(key, (g = make())); return g; }
const lin = (h: string) => new THREE.Color(h);
/** The palette's skin colours, a little warmer: on a real face the plain light tones look like paper. */
const skinTone = (h: string) => { const c = lin(h), m = Math.max(c.r, c.g, c.b); return c.setRGB(c.r * .9 * (c.r / m) ** .16, c.g * .9 * (c.g / m) ** .16, c.b * .9 * (c.b / m) ** .16); };
/** The pieces of a hair style on a head: some styles are another style, cut or moved. */
function hairParts(k: Kit, W: Who, cut: HairCut, to: Who): THREE.BufferGeometry[] {
  const s = k.src[W], m = k.head[W], E = m.ear, fit = W === to ? null : hairFit(k, W, to), hair = withoutCrumbs(k.nb[W].nb, (t) => s.tri[t] === 1, 150);
  const mid = (t: number, c: number) => (s.pos[s.idx[t * 3] * 3 + c] + s.pos[s.idx[t * 3 + 1] * 3 + c] + s.pos[s.idx[t * 3 + 2] * 3 + c]) / 3, tail = (t: number) => { const d = Math.abs(mid(t, 0) - E.x), y = mid(t, 1) - E.y; return (d > m.w * .5 + .012 && y < .12) || (d > m.w * .36 && y < -.02); }, side = m.w * .5 - .014;
  const tie = (t: number) => hair(t) && mid(t, 0) - E.x > m.w * .5 + .004 && mid(t, 1) < E.y + .09; // the left pigtail alone
  const make = (want: (t: number) => boolean, own: Warp | null, rigid = true, never: (t: number) => boolean = () => false) => build(k, W, pick(k, W, want, true).filter((t) => !never(t)), own || fit ? (v, b, w) => { own?.(v, b, w); fit?.(v, b, w); } : null, rigid);
  if (cut === "full") return [make(hair, null, W !== "woman")];
  if (cut === "mohawk") return [make(hair, (v) => { v.x = E.x + (v.x - E.x) * .2; v.z = E.z - .004 + (v.z - E.z) * .86; if (v.y > E.y) v.y = E.y + (v.y - E.y) * .76; })];
  if (cut === "bob") { const low = k.src[W].at.Head.y - .03; return [make(hair, (v) => { const e = THREE.MathUtils.smoothstep(E.y - v.y, 0, E.y - low); v.x = E.x + (v.x - E.x) * (1 + .03 * Math.sin(Math.PI * e) - .17 * e * e); v.z += (v.z < E.z ? .03 : -.012) * e * e; })]; }
  const cap = (t: number) => hair(t) && !tail(t);
  /** the hair where a pigtail was: pressed flat to the head */
  const flat = (v: THREE.Vector3) => { const d = v.x - E.x, over = Math.abs(d) - side; if (over > 0 && v.y < E.y + .12) v.x = E.x + Math.sign(d) * (side + over * .08); };
  if (cut === "side") return [make(cap, (v) => { flat(v); const d = v.x - E.x; v.x += .03 * Math.exp(-((d / .042) ** 2)) * THREE.MathUtils.smoothstep(v.y, E.y + .03, E.y + .09); v.y += .006 * (1 - THREE.MathUtils.smoothstep(d, -.05, .01)) * THREE.MathUtils.smoothstep(v.y, E.y + .05, E.y + .1); }, true, tail)];
  let x0 = 9, y1 = -9, zs = 0, n = 0; s.tri.forEach((_, t) => { if (tie(t)) { x0 = Math.min(x0, mid(t, 0)); y1 = Math.max(y1, mid(t, 1)); zs += mid(t, 2); n++; } }); zs /= Math.max(1, n);
  // one pigtail, turned to the back of the head and made longer
  return [make(cap, flat, true, tail), make(tie, (v) => { const a = v.x - x0, b = v.y - y1, c = v.z - zs; v.set(E.x + c * 1.25, E.y + .105 + b * 1.75 + a * .2, m.back + .03 - a * 1.35); })];
}
/** Extra colours of a whole outfit: skin, other trousers, white stripes along the sides. */
function outfitColours(k: Kit, w: Outfit, m: THREE.MeshStandardMaterial, look: Look) {
  const s = k.src[w], ref = new THREE.Color(0, 0, 0), c = new THREE.Color(); let n = 0; s.tri.forEach((t, i) => { if (t === 0) { c.setRGB(s.rgb[i * 3] / 255, s.rgb[i * 3 + 1] / 255, s.rgb[i * 3 + 2] / 255, THREE.SRGBColorSpace); ref.add(c); n++; } }); ref.multiplyScalar(1 / Math.max(1, n));
  const A = s.at, before = m.onBeforeCompile; m.defines = { ...m.defines, OUTFIT: 1 };
  m.onBeforeCompile = (sh, g) => { before(sh, g); Object.assign(sh.uniforms, { oSkin: { value: skinTone(look.skin) }, oSkinR: { value: ref }, oLegs: { value: look.trousers ? lin(look.trousers) : new THREE.Color(-1, -1, -1) }, oStripe: { value: look.stripes ? 1 : 0 }, oLegZ: { value: new THREE.Vector2(A.LeftUpLeg.z, A.LeftFoot.z) }, oChest: { value: A.Spine.y + .02 }, oAxis: { value: new THREE.Vector4(A.LeftLeg.z, A.Hips.y - .02, A.LeftForeArm.z, A.LeftHand.x - .03) } });
    sh.vertexShader = "varying vec3 vR, vN;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vR = position; vN = normal;");
    sh.fragmentShader = "varying vec3 vR, vN; uniform vec3 oSkin, oSkinR, oLegs; uniform float oStripe, oChest; uniform vec2 oLegZ; uniform vec4 oAxis;\n" + sh.fragmentShader; };
  return m;
}
/** The dress with another colour below the waist: a sweater and a skirt. */
function twoColours(m: THREE.MeshStandardMaterial, waist: number, skirt: string) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey(); m.onBeforeCompile = (sh, g) => { before(sh, g); Object.assign(sh.uniforms, { wY: { value: waist }, wC: { value: lin(skirt) } }); sh.vertexShader = "varying float vW;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vW = position.y;");
    sh.fragmentShader = "varying float vW; uniform float wY; uniform vec3 wC;\n" + sh.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n { float l2 = dot(diffuseColor.rgb, vec3(.3, .59, .11)) / max(.001, dot(uT, vec3(.3, .59, .11))); if (vW < wY) diffuseColor.rgb = wC * clamp(l2, .4, 1.5) * (1. - .45 * smoothstep(.012, .0, wY - vW)); else diffuseColor.rgb *= 1. - .16 * (1. - smoothstep(.0, .002, abs(vW - wY - .03))); }"); };
  m.customProgramCacheKey = () => key + "two"; return m;
}
/** Hair and scalp take the shape of the skull under them. */
function onSkull(m: THREE.MeshStandardMaterial, face: FaceUniforms) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey(); m.onBeforeCompile = (sh, g) => { before(sh, g); Object.assign(sh.uniforms, { fHead: face.fHead, fSkull: face.fSkull, fEyeY: face.fEyeY }); sh.vertexShader = SKULL_VERTEX + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n transformed = bendSkull(transformed);"); };
  m.customProgramCacheKey = () => key + "skull"; return m;
}
/** Cuts a pair of trousers off at a height (rest coordinates), with a sewn hem. */
function cutLegs(m: THREE.MeshStandardMaterial, y: number, hem = true) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey(); m.onBeforeCompile = (sh, g) => { before(sh, g); sh.uniforms.uCut = { value: y };
    sh.vertexShader = "varying float vCut;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vCut = position.y;");
    sh.fragmentShader = "varying float vCut; uniform float uCut;\n" + sh.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n if (vCut < uCut) discard; " + (hem ? "diffuseColor.rgb *= 1. - .3 * (1. - smoothstep(.0, .0016, abs(vCut - uCut - .017))) - .12 * (1. - smoothstep(.0, .017, vCut - uCut));" : "")); };
  m.customProgramCacheKey = () => key + "cut" + hem; return m;
}
/** Puts the bare legs of the dress model under another body: same joints, same floor. */
function legFit(k: Kit, B: Body): Warp {
  const A = k.src.dress.at, T = k.src[B].at, fat = B === "man" ? 1.14 : 1.02, joints = ["UpLeg", "Leg", "Foot"];
  return (v) => { const S = v.x > 0 ? "Left" : "Right", a = joints.map((j) => A[S + j]), b = joints.map((j) => T[S + j]); let i = v.y > a[1].y ? 0 : 1; const f = (a[i].y - v.y) / (a[i].y - a[i + 1].y);
    if (v.y < a[2].y) { v.sub(a[2]); v.set(v.x * fat, v.y * (b[2].y / a[2].y), v.z * fat).add(b[2]); return; }
    const ca = a[i].clone().lerp(a[i + 1], f), cb = b[i].clone().lerp(b[i + 1], f); v.set((v.x - ca.x) * fat + cb.x, cb.y, (v.z - ca.z) * fat + cb.z); };
}
/** Short hair in layers over the jaw: each layer is the skin moved a little outward, with holes between the hairs. */
function beardMaterial(face: FaceUniforms, length: number) {
  const m = new THREE.MeshStandardMaterial({ roughness: .9, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => { Object.assign(sh.uniforms, face, { bLen: { value: length } });
    sh.vertexShader = "attribute float aLayer; varying float vL; varying vec3 vB; uniform float bLen; uniform vec4 fLip, fPaint;\n" + FACE_VERTEX + BEARD_PLACE + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vL = aLayer; vB = position; float grow = smoothstep(-1., 3.5, beardAt(position, fPaint.z)), chin = 1. + .45 * smoothstep(uM.y - .015, fHead.y, position.y) * smoothstep(uFace.w, uFace.w + .05, position.z); transformed = bendFace(position) + normal * (.0005 + bLen * chin * grow * aLayer) - vec3(0., bLen * .6 * grow * aLayer * aLayer, 0.);");
    sh.fragmentShader = "varying float vL; varying vec3 vB;\n" + FACE_PIXEL + sh.fragmentShader.replace("#include <map_fragment>", `
      float b = beardAt(vB, fPaint.z), n = noise3(vec3(vB.x * 1500., vB.y * 620., vB.z * 1500.)), n2 = noise3(vB * 420.);
      if (min(1., b * .55) + (n - .5) * .7 + (n2 - .5) * .35 < .1 + vL * .62) discard;
      diffuseColor.rgb = fBeardC * (.5 + .9 * vL * vL + .9 * (n - .45));`); };
  m.customProgramCacheKey = () => "beard"; return m;
}
/** The skin where a beard can grow, BEARD_LAYERS times. */
function beardShell(k: Kit, w: Who) {
  const s = k.src[w], S = spotsOf(w), y0 = S.head[1] - .03, y1 = S.m[1] + .07, ear = k.head[w].ear.z - .012, ok = (i: number) => { const y = s.pos[i * 3 + 1]; return y > y0 && y < y1 && s.pos[i * 3 + 2] > ear; };
  const g = rounder(build(k, w, pick(k, w, (t) => s.tri[t] === 0 && [0, 1, 2].every((c) => ok(s.idx[t * 3 + c])), false), null), EARS), n = g.attributes.position.count, out = new THREE.BufferGeometry(), L = BEARD_LAYERS;
  for (const a of ["position", "normal", "skinIndex", "skinWeight"]) { const A = g.attributes[a], T = A.array.constructor as any, v = new T(A.array.length * L); for (let l = 0; l < L; l++) v.set(A.array, l * A.array.length); out.setAttribute(a, new THREE.BufferAttribute(v, A.itemSize)); }
  const la = new Float32Array(n * L), ix: number[] = []; for (let l = 0; l < L; l++) { la.fill(l / (L - 1), l * n, (l + 1) * n); for (const i of g.index!.array) ix.push(i + l * n); }
  out.setAttribute("aLayer", new THREE.BufferAttribute(la, 1)); out.setIndex(ix); return out;
}
/** mode 0 skin, 1 cloth, 2 hair, 3 as is, 5 trousers in another colour, 6 a whole outfit (only the coloured cloth and the skin change). Works on the picture colours, so folds and eyes stay. */
function material(k: Kit, w: Who, mode: number, color: string, hairColor = "#000", cloth = "#000") {
  const s = k.src[w], m = new THREE.MeshStandardMaterial({ map: s.tex, roughness: mode === 2 ? .6 : .85, metalness: 0, side: mode === 0 ? THREE.FrontSide : THREE.DoubleSide });
  s.tex.anisotropy = 8; const part = [0, 2, 1, 3, 2, 3, 2][mode], main = (i: number) => { const r = s.rgb[i * 3], g = s.rgb[i * 3 + 1], b = s.rgb[i * 3 + 2]; return mode !== 6 || (w === "hoodie" ? g < r * .5 && r > 60 : b > r * 1.3); }; const ref = new THREE.Color(0, 0, 0); let n = 0; const c = new THREE.Color();
  s.tri.forEach((t, i) => { if (t === part && main(i) && (mode !== 0 || s.rgb[i * 3] > (w === "hoodie" ? 80 : 120))) { c.setRGB(s.rgb[i * 3] / 255, s.rgb[i * 3 + 1] / 255, s.rgb[i * 3 + 2] / 255, THREE.SRGBColorSpace); ref.add(c); n++; } }); ref.multiplyScalar(1 / Math.max(1, n));
  const u = { uT: { value: mode === 0 ? skinTone(color) : lin(color) }, uR: { value: ref }, uMode: { value: mode }, uWho: { value: ["man", "woman", "dress", "hoodie", "overalls", "suit"].indexOf(w) }, uH: { value: hairColor === color ? skinTone(color) : lin(hairColor).multiplyScalar(.8) }, uNeck: { value: s.at.Head.y - .02 } }; if (mode === 0) m.defines = { ...m.defines, EDGE: 1 };
  m.onBeforeCompile = (sh) => { Object.assign(sh.uniforms, u); if (mode === 0) sh.vertexShader = "attribute float aEdge; varying float vEdge; varying float vBY; varying vec3 vB;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vEdge = aEdge; vBY = position.y; vB = position;"); sh.fragmentShader = "uniform vec3 uT, uR, uH; uniform int uMode, uWho;\n#ifdef EDGE\nvarying float vEdge; varying float vBY; varying vec3 vB; uniform float uNeck; uniform vec3 uCloth;\n#else\nconst float vEdge = 0.;\n#endif\n" + sh.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
    { vec3 c = diffuseColor.rgb, g = pow(c, vec3(1./2.2)); float mx = max(g.r, max(g.g, g.b)), mn = min(g.r, min(g.g, g.b)), sat = mx > 0. ? (mx - mn) / mx : 0., l = dot(c, vec3(.3, .59, .11)), lr = dot(uR, vec3(.3, .59, .11));
      float gy = mx - mn > .01 ? (g.g - g.b) / (mx - mn) : 0.; // hue inside the red..yellow wedge
      if (uMode == 0) { float m = smoothstep(.12, .24, sat) * smoothstep(.07, .27, l / lr); diffuseColor.rgb = mix(c, mix(c * uT / uR, uT * (.5 + .5 * clamp(l / lr, .3, 1.5)), .62), m); float dk = smoothstep(.2, .6, vEdge);
 dk *= 1. - smoothstep(.13, .36, l / lr); diffuseColor.rgb = mix(diffuseColor.rgb, uH, dk);
#ifdef EDGE
 if (uWho == 2 && g.g < g.r * .5) diffuseColor.rgb = uCloth * .9; else if (vBY < uNeck && (sat < .2 || g.g > g.r * .95)) diffuseColor.rgb = uT * .8;
#endif
 }
      else if (uMode == 1 || uMode == 4) { bool white = uWho == 0 && sat < .2 && l > .3; bool cloth = uWho == 2 ? g.g < g.r * .5 : uWho == 0 ? (white || (g.g > g.r * .99 && g.b < g.g * 1.01)) : (gy > .42 && g.r >= g.g); if (!cloth && uMode == 1) discard; if (!cloth || white) diffuseColor.rgb = uT; else diffuseColor.rgb = uT * clamp(l / lr, uMode == 4 ? .72 : .35, 1.7); }
#ifdef OUTFIT
      else if (uMode == 6) { bool blue = uWho == 4 ? g.b > g.r * 1.1 && g.b > g.g * 1.02 && sat > .1 : g.b > g.r * 1.2 && g.b > g.g * 1.04 && sat > .2, red = g.g < g.r * .52 && sat > .48; float lo = dot(oSkinR, vec3(.3, .59, .11));
        bool seam = uWho != 3 && sat < .3 && vR.y > .13 && vR.y < oAxis.y + .06 && abs(vR.x) < .3; // light lines where the picture is sewn together
        if (seam) diffuseColor.rgb = uT; else if (uWho == 3 ? red : blue) diffuseColor.rgb = uT * clamp(l / lr, .35, uWho == 4 ? 1.15 : 1.7);
        else if (uWho == 3 && blue && oLegs.r >= 0.) diffuseColor.rgb = oLegs * clamp(.35 + .65 * l / .1, .45, 1.5);
        else if (uWho == 4 && vR.y > oChest && abs(vR.x) < .13 && (l < .5 || sat > .08)) diffuseColor.rgb = vec3(.72); // old skin and shadow lines on the shirt's neck
        else if (g.r > g.g && g.g >= g.b && g.g > g.r * .5 && l > lo * .25) diffuseColor.rgb = mix(c, mix(c * oSkin / oSkinR, oSkin * (.5 + .5 * clamp(l / lo, .3, 1.5)), .62), smoothstep(.14, .26, sat));
        if (oStripe > .5) { float leg = (1. - smoothstep(.0068, .0082, abs(vR.z - mix(oLegZ.y, oLegZ.x, clamp((vR.y - .1) / (oAxis.y - .1), 0., 1.))))) * step(vR.y, oAxis.y) * step(.35, vN.x * sign(vR.x)) * step(.1, vR.y), arm = (1. - smoothstep(.0068, .0082, abs(vR.z - oAxis.z))) * step(.3, vN.y) * step(.16, abs(vR.x)) * step(abs(vR.x), oAxis.w); if (max(leg, arm) > 0. && (red || blue)) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86), max(leg, arm)); } }
#endif
      else if (uMode == 5) diffuseColor.rgb = uT * clamp(.45 + .55 * l / lr, .4, 1.45);
      else if (uMode == 2) { if (mx > .46) discard; diffuseColor.rgb = uT * clamp(.55 + .45 * l / lr, .5, 1.5); } }`); };
  if (w === "dress" && mode === 1) { const A = s.at, sit = { value: 0 }, box = { value: new THREE.Vector4(A.Hips.y - .02, A.LeftLeg.y + .12, A.Hips.z - .012, 0) }, prev = m.onBeforeCompile; m.userData.sit = sit; m.onBeforeCompile = (sh, r) => { prev(sh, r); sh.uniforms.uSit = sit; sh.uniforms.uBox = box; sh.vertexShader = "uniform float uSit; uniform vec4 uBox;\n" + sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n float lap = uSit * (1. - smoothstep(uBox.y, uBox.x, position.y)); transformed.z = mix(position.z, uBox.z + (position.z - uBox.z) * .7, lap); transformed.x *= 1. - .1 * lap;"); }; }
  m.customProgramCacheKey = () => "kit" + mode + (w === "dress" ? "d" : ""); (u as any).uCloth = { value: lin(cloth) }; return m;
}
/** An outfit model on this person: it keeps its own rest pose, its bones follow the same movement. P = where its joints are now. */
interface Worn { bones: THREE.Bone[]; A: Record<string, THREE.Vector3>; C: Record<string, THREE.Quaternion>; S: THREE.Matrix4[]; P: Record<string, THREE.Vector3> }
/** how wide each model is, next to the woman */
const GIRTH: Record<Who, number> = { man: 1.16, woman: 1, dress: 1, hoodie: 1, overalls: 1, suit: 1.16, film: 1, filmman: 1.16 };
export class Person {
  /** places where the game hangs things: same frames as the old rig, in village units (next to `group`, not inside it) */
  mounts = { handR: new THREE.Group(), handL: new THREE.Group(), elbowL: new THREE.Group(), chest: new THREE.Group(), head: new THREE.Group(), headTop: new THREE.Group() }; rig: Rig | null = null;
  group = new THREE.Group(); bones: THREE.Bone[]; at: Record<string, THREE.Vector3>; blender = new PoseBlender(0.3); C: Record<string, THREE.Quaternion> = {}; legs: number; sole: number; sit: { value: number }[] = []; extras: Worn[] = [];
  q: Record<string, THREE.Quaternion> = {}; p: Record<string, THREE.Vector3> = {}; seatY = 0;
  /** size of the whole avatar (the counter does not grow with it), and how much each hand follows its target */
  size = 1; private follow = { left: 0, right: 0 }; private last: { left?: Reach; right?: Reach } = {};
  /** the head can come from another model; `moved` puts it on this neck */
  H: Who; moved: THREE.Vector3;
  /** the film head: its eyes move, and it gets soft light from all sides */
  film: FilmUniforms | null = null; filmSkin: THREE.MeshPhysicalMaterial | null = null; scalpSkin: THREE.MeshStandardMaterial | null = null; private look2 = { at: 1, x: 0, y: 0 };
  face: FaceUniforms; blinkAt: number; blink = 0; happy = 0; open = 0; clock = 0;
  constructor(public k: Kit, public look: Look) {
    this.blinkAt = .6 + Math.random() * 2.5; const B = look.body; const s = k.src[B]; this.at = s.at; this.H = look.head; this.moved = V(); this.moved.set(0, SPOTS[B].head[1] - SPOTS[this.H].head[1], neckSize(s, SPOTS[B].head[1]).cz - neckSize(k.src[this.H], SPOTS[this.H].head[1]).cz); this.face = faceUniforms(this.H, look.face, k.head[this.H].n.z - .075 + this.moved.z, this.moved); this.bones = ORDER.map((n) => { const b = new THREE.Bone(); b.name = n; b.position.copy(this.at[n]); b.matrixAutoUpdate = true; this.group.add(b); this.q[n] = new THREE.Quaternion(); this.p[n] = this.at[n].clone(); return b; });
    const inv = ORDER.map((n) => new THREE.Matrix4().makeTranslation(-this.at[n].x, -this.at[n].y, -this.at[n].z)); const sk = new THREE.Skeleton(this.bones, inv);
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.SkinnedMesh(g, m); o.bind(sk, new THREE.Matrix4()); o.frustumCulled = false; o.raycast = () => {}; o.castShadow = o.receiveShadow = true; this.group.add(o); return o; };
    const part = (w: Who, p: Part) => { const i = PARTS.indexOf(p); return (t: number) => k.src[w].tri[t] === i; };
    const armBone = (w: Who) => { const s2 = k.src[w], sJ = s2.geo.attributes.skinIndex, sW = s2.geo.attributes.skinWeight; return (t: number) => { let a = 0; for (let c = 0; c < 3; c++) for (let j = 0; j < 4; j++) { const i = s2.idx[t * 3 + c]; if (/Arm|Hand/.test(s2.names[sJ.getComponent(i, j)])) a += sW.getComponent(i, j); } return a > 1.5; }; };
    const bald = look.hair === "none" && !look.buzz, roots = bald ? look.skin : look.hairColor;
    const H: Who = this.H, headSkin = part(H, "skin"), headArm = armBone(H), moved = this.moved, isSkin = part(B, "skin"), arm = armBone(B), cyT = (w: Who, t: number) => { const q = k.src[w]; return (q.pos[q.idx[t * 3] * 3 + 1] + q.pos[q.idx[t * 3 + 1] * 3 + 1] + q.pos[q.idx[t * 3 + 2] * 3 + 1]) / 3; };
    const czT = (w: Who, t: number) => { const q = k.src[w]; return (q.pos[q.idx[t * 3] * 3 + 2] + q.pos[q.idx[t * 3 + 1] * 3 + 2] + q.pos[q.idx[t * 3 + 2] * 3 + 2]) / 3; };
    const bare = look.hair === "none", tidy = tidyHead(k, H, bare);
    const wear = (T: Outfit) => {
      // a T-pose outfit keeps its own rest pose: its bones are driven by the same movement
      const A: Record<string, THREE.Vector3> = {}; for (const n of ORDER) A[n] = k.src[T].at[n].clone();
      // the turning point sits high in the shoulder, so that the cloth on top does not stick out when the arm hangs
      for (const n of ["LeftArm", "RightArm"]) A[n].y += { dress: .024, hoodie: .012, overalls: .016, suit: .03 }[T];
      const fat = GIRTH[B] / GIRTH[T], arms = T === "dress" ? .86 : 1, sh = (this.at.LeftArm.x - .02) / A.LeftArm.x, C: Record<string, THREE.Quaternion> = {};
      const S = ORDER.map((n) => { const c = CHILD[n]; C[n] = new THREE.Quaternion(); if (!c) return new THREE.Matrix4(); const d = A[c].clone().sub(A[n]), L = this.at[c].distanceTo(this.at[n]) / d.length(); d.normalize(); if (/Arm|Hand|UpLeg|Leg/.test(n)) C[n].setFromUnitVectors(d, V(0, -1, /Leg/.test(n) ? -d.z / d.y * .6 : .06).normalize());
        if (/Hips|Spine|neck|Shoulder/.test(n)) { const u = /Spine$|neck|Shoulder/.test(n) ? sh : /Spine01/.test(n) ? (sh + 1) / 2 : 1; return new THREE.Matrix4().makeScale(/neck/.test(n) ? fat : u * (!/Spine$|Shoulder/.test(n) ? fat : 1), /Shoulder/.test(n) ? 1 : L, fat); } const r = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d)), th = fat * (/(Left|Right)Arm/.test(n) ? arms : 1); return r.clone().multiply(new THREE.Matrix4().makeScale(th, /Foot|Toe/.test(n) ? fat : L, th)).multiply(r.clone().invert()); });
      // the collar goes around this person's neck
      if (B !== MEASURED_ON[T]) { const d = neckZ(k.src[B]) - this.at.neck.z - (neckZ(k.src[T]) - A.neck.z) * fat; for (const [n, f] of [["Spine01", .2], ["Spine", .6], ["LeftShoulder", .6], ["RightShoulder", .6], ["neck", 1]] as const) A[n].z -= d * f / fat; }
      const bones = ORDER.map((n) => { const b = new THREE.Bone(); b.name = T + n; b.matrixAutoUpdate = false; this.group.add(b); return b; }); this.extras.push({ bones, A, C, S, P: {} });
      const sk2 = new THREE.Skeleton(bones, ORDER.map((n) => new THREE.Matrix4().makeTranslation(-A[n].x, -A[n].y, -A[n].z)));
      return (g: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.SkinnedMesh(g, m); o.bind(sk2, new THREE.Matrix4()); o.frustumCulled = false; o.raycast = () => {}; o.castShadow = o.receiveShadow = true; if (m.userData.sit) this.sit.push(m.userData.sit); this.group.add(o); };
    };
    const clean = (T: Who, near = 0) => (t: number) => k.src[T].tri[t] === 0 && cyT(T, t) > k.src[T].at.Spine.y - .06 && (near ? Math.abs(k.src[T].pos[k.src[T].idx[t * 3] * 3]) < near : !armBone(T)(t)); // the bare skin around a neckline: the new neck replaces it
    let hole: Ring | null = null;
    const scrap = (T: Who, t: number) => { const ring = rings.get(`ring-${T}`), s = k.src[T], c = V(), p = V(); if (!ring) return false; for (let j = 0; j < 3; j++) c.addScaledVector(p.fromArray(s.pos, s.idx[t * 3 + j] * 3), 1 / 3); return insideHole(c, ring); };
    /** a sewn band on the neck hole of an outfit, and the same ring on this body */
    const collar = (T: Who, put: (g: THREE.BufferGeometry, m: THREE.Material) => unknown, color: string | null, onBody: (v: THREE.Vector3, up: number) => THREE.Vector3) => {
      const key = `ring-${T}`, ring = rings.get(key) ?? neckline(k.src[T], k.nb[T].nb, SPOTS[T].head[1]); if (!ring) return; rings.set(key, ring);
      if (color) put(geom(k, `band-${T}-${T === "man" ? B : ""}`, () => { const g = collarBand(k.src[T].at, ring); if (T === "man" && B !== "man") { const f = refit(k, T, B), P = g.attributes.position, v = V(); for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); f(v, [3, 4, 0, 0], [1, 0, 0, 0]); P.setXYZ(i, v.x, v.y, v.z); } g.computeVertexNormals(); } return g; }), new THREE.MeshStandardMaterial({ color: lin(color), roughness: .88 }));
      const n = ring.r.length, pts = ring.r.map((r, i) => { const a = (i / n) * Math.PI * 2; return onBody(V(ring.cx + Math.cos(a) * r, ring.y[i], ring.cz + Math.sin(a) * r), THREE.MathUtils.smoothstep(ring.y[i], k.src[T].at.Spine.y, k.src[T].at.neck.y + .02)); }), cz = pts.reduce((q, v) => q + v.z, 0) / n;
      hole = { cx: 0, cz, r: pts.map((v) => Math.hypot(v.x, v.z - cz) - (T === "suit" ? .012 : 0)), y: pts.map((v) => (T === "suit" ? Math.max(v.y, this.at.neck.y + (B === "man" ? -.005 : .012)) : v.y)) };
    };
    const worn = (v: THREE.Vector3, up: number) => { const X = this.extras[this.extras.length - 1], o = V(); for (const [n, w] of [["Spine", 1 - up], ["neck", up]] as const) o.addScaledVector(v.clone().sub(X.A[n]).applyMatrix4(X.S[ORDER.indexOf(n)]).add(this.at[n]), w); return o; };
    if (look.top === "dress") {
      const put = wear("dress"), A = k.src.dress.at, dSkin = part("dress", "skin"), long = look.sleeves, bare = armBone("dress");
      put(geom(k, `dress-skin-${!!long}`, () => build(k, "dress", pick(k, "dress", (t) => dSkin(t) && cyT("dress", t) < A.neck.y + .03, true).filter((t) => (dSkin(t) || cyT("dress", t) > A.Spine01.y) && !(long && bare(t)) && !clean("dress")(t)), null)), material(k, "dress", 0, look.skin, look.hairColor, look.topColor));
      collar("dress", put, look.topColor, worn);
      const cloth = material(k, "dress", 1, look.topColor); put(geom(k, "dress-top", () => build(k, "dress", pick(k, "dress", part("dress", "top"), true).filter((t) => !scrap("dress", t)), null)), look.skirtColor ? twoColours(cloth, A.Spine02.y - .012, look.skirtColor) : cloth); put(geom(k, "dress-shoes", () => build(k, "dress", pick(k, "dress", part("dress", "shoes"), false), null)), material(k, "dress", 3, ""));
      if (long) { const s2 = k.src[long], L = s2.at, q = (t: number) => Math.abs(s2.pos[s2.idx[t * 3] * 3] + s2.pos[s2.idx[t * 3 + 1] * 3] + s2.pos[s2.idx[t * 3 + 2] * 3]) / 3, x0 = L.LeftArm.x + .045;
        wear(long)(geom(k, `sleeves-${long}`, () => build(k, long, pick(k, long, (t) => s2.tri[t] !== 1 && q(t) > x0 && armBone(long)(t), false), (v) => { const e = .8 + .2 * THREE.MathUtils.smoothstep(Math.abs(v.x), x0, x0 + .12), c = L.LeftArm.clone().lerp(L.LeftForeArm, THREE.MathUtils.clamp((Math.abs(v.x) - L.LeftArm.x) / (L.LeftForeArm.x - L.LeftArm.x), 0, 1)); v.y = c.y + (v.y - c.y) * e; v.z = c.z + (v.z - c.z) * e; })), outfitColours(k, long, material(k, long, 6, look.topColor), look)); }
    } else if (isOutfit(look.top)) {
      const T = look.top, s2 = k.src[T], put = wear(T), skinNear = clean(T);
      put(geom(k, `outfit-${T}`, () => build(k, T, pick(k, T, (t) => s2.tri[t] === 2 || (s2.tri[t] === 0 && cyT(T, t) < s2.at.neck.y + .03 && !(T === "overalls" && skinNear(t))), false), null)), outfitColours(k, T, material(k, T, 6, look.topColor), look));
      collar(T, put, T === "overalls" ? "#f3f3ef" : null, worn);
    } else {
    const same = look.top === B, T = look.top, tSkin = part(T, "skin"), tArm = armBone(T);
    { const f = same ? null : refit(k, T, B); collar(T, add, look.topColor, (v, up) => { f?.(v, [3, 4, 0, 0], [1 - up, up, 0, 0]); return v; }); }
    add(geom(k, `arms-${T}-${B}`, () => build(k, T, pick(k, T, (t) => tSkin(t) && tArm(t) && !clean(T, .14)(t), false), same ? null : refit(k, T, B))), material(k, T, 0, look.skin, look.hairColor));
    add(geom(k, `top-${T}-${B}`, () => build(k, T, pick(k, T, part(T, "top"), true).filter((t) => !scrap(T, t)), same ? null : refit(k, T, B))), material(k, T, 1, look.topColor));
    if (look.legs === "shorts") {
      const cut = this.at.LeftLeg.y + .075, D = k.src.dress.at.LeftLeg.y + .2, bare = part("dress", "skin"), axis = (x: number, y: number) => { const S = x > 0 ? "Left" : "Right", a = this.at[S + "UpLeg"], b = this.at[S + "Leg"]; return a.clone().lerp(b, THREE.MathUtils.clamp((a.y - y) / (a.y - b.y), 0, 1)); };
      const wide: Warp = (v) => { const e = THREE.MathUtils.smoothstep(this.at.Hips.y - .12 - v.y, 0, .22), c = axis(v.x, v.y); v.x = c.x + (v.x - c.x) * (1 + .13 * e); v.z = c.z + (v.z - c.z) * (1 + .13 * e); };
      add(geom(k, `shorts-${B}`, () => build(k, B, pick(k, B, (t) => part(B, "pants")(t) && cyT(B, t) > cut - .03, true), wide)), cutLegs(material(k, B, 5, "#b9a27c"), cut));
      add(geom(k, `bare-${B}`, () => build(k, "dress", pick(k, "dress", (t) => bare(t) && cyT("dress", t) < D, true).filter((t) => cyT("dress", t) < D), legFit(k, B))), material(k, "dress", 0, look.skin, look.hairColor, look.skin));
      add(geom(k, `trainers-${B}`, () => build(k, "dress", pick(k, "dress", part("dress", "shoes"), false), legFit(k, B))), material(k, "dress", 3, ""));
    } else {
    add(geom(k, `legs-${B}`, () => build(k, B, pick(k, B, (t) => part(B, "pants")(t) || part(B, "shoes")(t), false), null)), material(k, B, 3, "#fff"));
    }
    }
    const own = look.hair === H;
    {
      const s3 = k.src[H] as FilmSrc, chin = SPOTS[H].head[1], ring = hole as Ring | null, n = ring ? ring.r.length : 0, front = ring ? (ring.r[Math.round(n / 4)] + ring.r[Math.round(n * .75)]) / 2 : .058, sides = ring ? (ring.r[0] + ring.r[n / 2]) / 2 : .058;
      const mid = neckSize(s3, chin).cz + moved.z;
      // its own neck goes down into the neck hole
      this.film = filmUniforms({ skin: skinTone(look.skin), hair: lin(look.hairColor), bald, ownBrows: look.ownBrows, neck: { y: ring ? Math.min(...ring.y) - .035 : chin + moved.y - .1, r: ring ? 9 : front * 1.03, flat: front / sides, z: ring ? ring.cz : s3.neckZ + moved.z, chin: chin + moved.y } });
      this.filmSkin = filmMaterial(s3, this.face, this.film);
      add(geom(k, `${H}-${B}-${own}-${bare}-${look.top}`, () => build(k, H, pick(k, H, (t) => (own || s3.tri[t] === 0 || cyT(H, t) < chin - .012) && cyT(H, t) > chin - .16, false), (v, b, w) => { if (bare) tidy(v, b, w); v.add(moved); if (ring && v.y < chin + moved.y - .006) fillHole(v, ring, mid); })), this.filmSkin);
    }
    const shift = (g: THREE.BufferGeometry) => g.translate(moved.x, moved.y, moved.z);
    if (look.face.beardLength) add(geom(k, `beard-${H}-${B}`, () => shift(beardShell(k, H))), beardMaterial(this.face, look.face.beardLength)).castShadow = false;
    if (look.hair !== "none" && !own) { const W = look.hair, parts = ["a", "b"].slice(0, look.cut === "ponytail" ? 2 : 1); let made: THREE.BufferGeometry[] | null = null;
      parts.forEach((q, n) => { const m = onSkull(isFilm(W) ? filmHair(k.src[W] as FilmSrc, lin(look.hairColor)) : material(k, W, 2, look.hairColor), this.face); add(geom(k, `hair-${W}-${look.cut}-${H}-${B}-${q}`, () => shift((made ??= hairParts(k, W, look.cut, H))[n])), look.cut === "bob" ? cutLegs(m, this.face.fHead.value.y - .004, false) : m); }); }
    if (!own) add(geom(k, `scalp-${H}-${B}-${bare}-${!look.buzz && look.hair !== "none"}`, () => shift(scalp(k, H, bare, !look.buzz && look.hair !== "none"))), onSkull(this.scalpSkin = new THREE.MeshStandardMaterial({ color: bald ? skinTone(look.skin) : lin(look.hairColor).multiplyScalar(.8), roughness: .9 }), this.face));
    for (const n of ORDER) { const c = CHILD[n]; this.C[n] = new THREE.Quaternion(); if (c && /Arm|Hand|UpLeg|Leg/.test(n)) { const d = this.at[c].clone().sub(this.at[n]).normalize(); this.C[n].setFromUnitVectors(d, V(0, d.y, /Leg/.test(n) ? d.z : d.z * .4).normalize()); } }
    this.group.scale.set(UNIT * look.width, UNIT, UNIT * look.width);
    this.legs = this.at.Hips.y; this.sole = this.at.LeftToeBase.y;
  }
  /** Same joint angles as today's avatar (Avatar.tsx applyRig), on the new skeleton. */
  update(pose: AvatarPose, dt: number) {
    const r: Rig = { ...this.blender.update(pose, dt) }; if (pose.walking) { r.ltf *= .72; r.rtf *= .72; r.lk *= .68; r.rk *= .68; } else if (pose.anim === "sit") { r.le *= .62; r.re *= .62; }
    const onBike = pose.anim === "bike"; if (onBike) { r.sx += .38; r.hx -= .34; } const lying = Math.abs(r.bx) > 1, sit = onBike || lying ? 0 : THREE.MathUtils.clamp((r.ltf + r.rtf - 1.6) / 1.2, 0, 1) * (1 - r.g); this.rig = r;
    if (sit > 0) { const A = this.at, thigh = A.LeftUpLeg.y - A.LeftLeg.y, shin = A.LeftLeg.y - A.LeftFoot.y, hip = .25 / UNIT + .085; r.lk += (kneeForFloor(r.ltf, r.lk, hip, thigh, shin, A.LeftFoot.y) - r.lk) * sit; r.rk += (kneeForFloor(r.rtf, r.rk, hip, thigh, shin, A.LeftFoot.y) - r.rk) * sit; }
    const E = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)), q = this.q;
    // the face: same moods as today's avatar, plus blinking
    this.clock += dt; const f = faceFor(pose); let shut = f.eyes === "closed" || f.eyes === "cry" ? 1 : 0; if (!shut && this.clock > this.blinkAt) { if (this.clock > this.blinkAt + .17) this.blinkAt = this.clock + 2 + Math.random() * 3; else shut = 1; }
    const to = (a: number, b: number, sp: number) => a + (b - a) * (1 - Math.exp(-dt * sp)); this.blink = to(this.blink, shut, 38); this.happy = f.eyes === "happy" ? 1 : 0; const chat = pose.anim === "talk" || pose.anim === "phone" ? Math.max(0, .5 + .35 * Math.sin(pose.animTime * 13) + .25 * Math.sin(pose.animTime * 7.3 + 1)) : 1;
    this.open = to(this.open, pose.walking && pose.anim === "idle" ? 0 : f.mouth === "open" ? .85 * chat : f.mouth === "o" ? .5 : 0, 20); const F = this.face, rest = this.look.face, md = MOUTH_MOOD[f.mouth === "flat" || f.mouth === "frown" || f.mouth === "pucker" ? f.mouth : "base"];
    const talking = f.mouth === "open" || f.mouth === "o", glad = this.happy || (rest.happy && f.eyes === "base" ? 1 : 0), yawn = md.curve ? 0 : rest.open;
    F.uFace.value.set(glad ? 0 : rest.lids + (1 - rest.lids) * this.blink, glad, talking ? this.open : Math.max(this.open, yawn), F.uFace.value.w); F.fBrow2.value.w = talking || md.curve || md.pucker ? 0 : rest.tongue; F.fMood.value.set(to(F.fMood.value.x, Math.max(md.curve, -1.9 - rest.mouth[2]), 12), to(F.fMood.value.y, md.pucker, 12), glad ? 0 : rest.wink, 0);
    if (this.film) { const g = this.look2; if (this.clock > g.at) { g.at = this.clock + .9 + Math.random() * 2.4; const away = Math.random() < .45; g.x = away ? (Math.random() - .5) * .007 : 0; g.y = away ? (Math.random() - .5) * .002 : 0; } const e = this.film.uGaze.value; e.set(to(e.x, g.x, 22), to(e.y, g.y, 22)); }
    const R: Record<string, THREE.Quaternion> = {}; const mul = (...a: THREE.Quaternion[]) => a.reduce((s, x) => s.multiply(x), new THREE.Quaternion());
    const body = E(r.bx, r.by, r.bz), sp = (f: number) => E(r.sx * f, r.sy * f, r.sz * f), hd = (f: number) => E(r.hx * f, r.hy * f, r.hz * f);
    R.Hips = body; R.Spine02 = mul(body, sp(.35)); R.Spine01 = mul(body, sp(.7)); R.Spine = mul(body, sp(1)); R.neck = mul(R.Spine, hd(.45)); R.Head = mul(R.Spine, hd(1));
    R.LeftShoulder = R.RightShoulder = R.Spine; const out = (o: number) => Math.max(o, this.extras.length ? .2 : .13);
    R.LeftArm = mul(R.Spine, E(-r.lsf, r.lst, out(r.lso))); R.RightArm = mul(R.Spine, E(-r.rsf, -r.rst, -out(r.rso)));
    R.LeftForeArm = mul(R.LeftArm, E(-r.le, 0, r.lez)); R.RightForeArm = mul(R.RightArm, E(-r.re, 0, -r.rez)); R.LeftHand = mul(R.LeftForeArm, E(-r.lw, 0, 0)); R.RightHand = mul(R.RightForeArm, E(-r.rw, 0, 0));
    R.LeftUpLeg = mul(body, E(-r.ltf, 0, r.lto)); R.RightUpLeg = mul(body, E(-r.rtf, 0, -r.rto)); R.LeftLeg = mul(R.LeftUpLeg, E(r.lk, 0, 0)); R.RightLeg = mul(R.RightUpLeg, E(r.rk, 0, 0));
    R.LeftFoot = mul(R.LeftLeg, E(r.ltf - r.lk, 0, 0)); R.RightFoot = mul(R.RightLeg, E(r.rtf - r.rk, 0, 0));
    if (onBike) this.ride(pose, R);
    const lap = THREE.MathUtils.clamp((r.ltf + r.rtf) / 2.6, 0, 1); this.sit.forEach((u) => (u.value = lap));
    const XS = this.extras, X = XS[0], XA = XS[XS.length - 1], Rw: Record<string, THREE.Quaternion> = {}; // X moves the legs, XA the arms
    const lay = () => {
      for (const n of ORDER) { const P = PARENT[n]; if (R[n]) q[n].copy(R[n]).multiply(this.C[n]); else q[n].copy(q[P]); if (n === "Hips") this.p.Hips.set(0, onBike ? (BIKE_SEAT_TOP * BIKE_BIG) / UNIT + .17 : this.legs, this.at.Hips.z + (r.z + .27 * Math.sin(r.bx) * (lying ? 1 : 0)) / UNIT); else this.p[n].copy(this.at[n]).sub(this.at[P]).applyQuaternion(q[P]).add(this.p[P]); }
      for (const n of ORDER) Rw[n] = R[n] ?? Rw[PARENT[n]];
      for (const X of XS) { const P2 = X.P; ORDER.forEach((n) => { const Q = PARENT[n]; if (/ForeArm|Hand|Leg$|Foot|Toe/.test(n) && !/UpLeg/.test(n)) P2[n] = X.A[n].clone().sub(X.A[Q]).applyMatrix4(X.S[ORDER.indexOf(Q)]).applyQuaternion(Rw[Q].clone().multiply(X.C[Q])).add(P2[Q]); else { P2[n] = this.p[n].clone(); if (/(Left|Right)Arm/.test(n)) P2[n].add(V(n[0] === "L" ? -.02 : .02, 0, 0).applyQuaternion(Rw.Spine)); } }); }
    };
    lay();
    // stand on the lower foot (or sit on the seat)
    const pp = X ? X.P : this.p, aa = X ? X.A : this.at, low = Math.min(pp.LeftToeBase.y - aa.LeftToeBase.y, pp.RightToeBase.y - aa.RightToeBase.y, pp.LeftFoot.y - aa.LeftFoot.y, pp.RightFoot.y - aa.RightFoot.y);
    // feet on the floor (standing), hips on the seat, or the hips where the movement wants them (swimming, lying)
    const free = lying ? hipHeight(r) / UNIT - this.p.Hips.y : .25 / UNIT + r.y / UNIT - (this.p.LeftUpLeg.y + this.p.RightUpLeg.y) / 2 + (X ? .1 : .085), dy = onBike ? 0 : THREE.MathUtils.lerp(free, -low + Math.max(0, r.y) / UNIT, r.g);
    if (this.reach(pose, dt, R, XA ? XA.P : this.p, XA ? XA.A : this.at, dy)) lay();
    ORDER.forEach((n, i) => { this.bones[i].position.copy(this.p[n]); this.bones[i].position.y += dy; this.bones[i].quaternion.copy(q[n]); });
    const one = V(1, 1, 1); for (const X of XS) { const P2 = X.P; ORDER.forEach((n, i) => { P2[n].y += dy; X.bones[i].matrix.compose(P2[n], Rw[n].clone().multiply(X.C[n]), one).multiply(X.S[i]); X.bones[i].matrixWorldNeedsUpdate = true; }); }
    const M = this.mounts, put = (m: THREE.Group, n: string, x = 0, y = 0, z = 0) => { const b = XA && /Arm|Hand/.test(n) ? XA.P[n] : this.bones[ORDER.indexOf(n)].position; m.quaternion.copy(Rw[n]); m.position.set(x, y, z).applyQuaternion(Rw[n]).add(b).multiply(this.group.scale); };
    const H = this.k.head[this.H], h = this.at.Head.clone().sub(this.moved); put(M.handR, "RightHand", 0, -.045, .01); put(M.handL, "LeftHand", 0, -.045, .01); put(M.elbowL, "LeftForeArm"); put(M.head, "Head", H.mid.x - h.x, H.mid.y + .006 - h.y, H.mid.z - h.z); put(M.headTop, "Head", 0, H.skull[0] + .03 - h.y, 0);
    M.chest.quaternion.copy(Rw.Spine); M.chest.position.copy(this.bones[0].position).multiply(this.group.scale);
  }
  private ear(side: "left" | "right", turn: THREE.Quaternion, head: THREE.Vector3) { const H = this.k.head[this.H]; return H.mid.clone().add(this.moved).sub(this.at.Head).add(V(H.w * (side === "left" ? .44 : -.44), 0, 0)).applyQuaternion(turn).add(head); }
  /** Moves the arms to real targets (wave, knife, spoon), fading in and out. True when an arm changed. */
  private reach(pose: AvatarPose, dt: number, R: Record<string, THREE.Quaternion>, pp: Record<string, THREE.Vector3>, aa: Record<string, THREE.Vector3>, dy: number): boolean {
    const want = pose.walking ? null : reachFor(pose.anim, pose.animTime), g = this.group.scale, s = this.size; let any = false;
    for (const side of ["left", "right"] as const) {
      const now = want?.[side]; if (now) this.last[side] = now;
      const w = this.follow[side] = THREE.MathUtils.clamp(this.follow[side] + (now ? dt : -dt) / .3, 0, 1), to = this.last[side]; if (!w || !to) continue;
      const S = side === "left" ? "Left" : "Right", from = pp[S + "Arm"].clone(), k = THREE.MathUtils.smoothstep(w, 0, 1);
      const at = to.from === "floor" ? V(to.at[0] / s / g.x, to.at[1] / s / g.y - dy, to.at[2] / s / g.z) : (to.from === "ear" ? this.ear(side, R.Head, pp.Head) : from.clone()).add(V(...to.at));
      const arm = bendArm(from, at, aa[S + "Arm"].distanceTo(aa[S + "ForeArm"]), aa[S + "ForeArm"].distanceTo(aa[S + "Hand"]), V(...to.pole)), hand = handTurn(V(...to.fingers), V(...to.palm), side);
      R[S + "Arm"] = R[S + "Arm"].clone().slerp(arm.upper, k); R[S + "ForeArm"] = R[S + "ForeArm"].clone().slerp(rollToHand(arm.lower, hand), k); R[S + "Hand"] = R[S + "Hand"].clone().slerp(hand, k); any = true;
    }
    return any;
  }
  /** Hands on the bar and feet on the pedals, whatever the length of the arms and legs. */
  private ride(pose: AvatarPose, R: Record<string, THREE.Quaternion>) {
    const c = bikeCrank(pose), S = BIKE_BIG / UNIT, hips = V(0, BIKE_SEAT_TOP * S + .17, this.at.Hips.z), spine = (n: string) => { const chain = ["Hips", "Spine02", "Spine01", "Spine", ...(n[0] === "L" ? ["LeftShoulder", "LeftArm"] : ["RightShoulder", "RightArm"])], o = hips.clone(); for (let i = 1; i < chain.length; i++) o.add(this.at[chain[i]].clone().sub(this.at[chain[i - 1]]).applyQuaternion(R[chain[i - 1]])); return o; };
    const bend = (a: string, b: string, from: THREE.Vector3, to: THREE.Vector3, pole: THREE.Vector3) => { const e = CHILD[b], l1 = this.at[b].distanceTo(this.at[a]), l2 = this.at[e].distanceTo(this.at[b]), d = to.clone().sub(from), L = Math.min(d.length(), (l1 + l2) * .995); d.normalize(); const side = pole.clone().addScaledVector(d, -pole.dot(d)).normalize(), ca = THREE.MathUtils.clamp((l1 * l1 + L * L - l2 * l2) / (2 * l1 * L), -1, 1), k = d.clone().multiplyScalar(ca * l1).addScaledVector(side, Math.sqrt(1 - ca * ca) * l1), DN = V(0, -1, 0); R[a] = new THREE.Quaternion().setFromUnitVectors(DN, k.clone().normalize()); R[b] = new THREE.Quaternion().setFromUnitVectors(DN, d.clone().multiplyScalar(L).sub(k).normalize()); };
    for (const s of [1, -1] as const) { const n = s === 1 ? "Left" : "Right", a = c + (s === 1 ? 0 : Math.PI), hip = this.at[n + "UpLeg"].clone().sub(this.at.Hips).add(hips);
      bend(n + "UpLeg", n + "Leg", hip, V(s * .078 * S, (BIKE.crankY - BIKE.crankR * Math.cos(a)) * S + this.at.LeftFoot.y, (BIKE.crankZ - BIKE.crankR * Math.sin(a)) * S - .05), V(s * .12, .3, 1)); R[n + "Foot"] = new THREE.Quaternion();
      bend(n + "Arm", n + "ForeArm", spine(n), V(s * .17 * S, BIKE_BAR.y * S + .05, BIKE_BAR.z * S - .07), V(s * .7, -1, -.2)); R[n + "Hand"] = R[n + "ForeArm"]; }
  }
  dispose() { this.group.traverse((o) => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh) { (m.material as THREE.Material).dispose(); m.skeleton.dispose(); } }); this.group.removeFromParent(); }
}
function rigid(g: THREE.BufferGeometry, bone: (y: number) => [number, number, number]) { const n = g.attributes.position.count, J = new Uint16Array(n * 4), W = new Float32Array(n * 4); for (let i = 0; i < n; i++) { const [a, b, w] = bone(g.attributes.position.getY(i)); J[i * 4] = a; J[i * 4 + 1] = b; W[i * 4] = 1 - w; W[i * 4 + 1] = w; } g.setAttribute("skinIndex", new THREE.BufferAttribute(J, 4)); g.setAttribute("skinWeight", new THREE.BufferAttribute(W, 4)); return g; }
/** A skull under the hair, so no hole shows when another hair style sits on it. */
/** Without hair: 1 where the skull is on top (forehead, temples), 0 where the face is. */
const skullMask = (k: Kit, w: Who) => { const S = SPOTS[w], h = k.head[w], ss = THREE.MathUtils.smoothstep, top = Math.max(S.bl[1], S.br[1]) + .005, side = Math.max(S.r[0] + S.r[2], S.l[2] - S.l[0]) + .014;
  return (v: THREE.Vector3) => Math.max(ss(v.y, top, top + .03), ss(Math.abs(v.x - h.ear.x), side, side + .012) * ss(v.y, S.head[2] + .01, S.head[2] + .035)); };
/** The bare skull of a head. */
const skullOf = (k: Kit, w: Who): Skull => { const h = k.head[w], [top, zf, zb] = h.skull, cy = h.mid.y + .028; return { c: V(h.ear.x, cy, (zf + zb) / 2), r: V(h.w * .44, top - cy, (zf - zb) / 2) }; };
/** Without hair: brings the forehead of the round skull forward to where it is on the model, softly up to the crown. */
function foreheadOf(k: Kit, w: Who): (v: THREE.Vector3, amount: number) => void {
  const s = k.src[w], S = SPOTS[w], { c, r } = skullOf(k, w), brow = Math.max(S.bl[1], S.br[1]), y = brow + .014, zs: number[] = [], ss = THREE.MathUtils.smoothstep;
  for (let i = 0; i < s.tri.length * 3; i++) { const q = s.idx[i] * 3; if (s.tri[Math.floor(i / 3)] === 0 && Math.abs(s.pos[q] - c.x) < .02 && Math.abs(s.pos[q + 1] - y) < .006 && s.pos[q + 2] > c.z) zs.push(s.pos[q + 2]); }
  const far = zs.length ? THREE.MathUtils.clamp(zs.sort((a, b) => a - b)[zs.length >> 1] - .003 - c.z - r.z * Math.sqrt(1 - ((y - c.y) / r.y) ** 2), 0, .015) : 0; // at most 1.5 cm: a curl on the forehead is not the forehead
  return (v, amount) => { if (v.z > c.z) v.z += amount * far * ss(v.y, brow - .004, brow + .02) * (1 - THREE.MathUtils.clamp((v.y - brow - .02) / (c.y + r.y - brow - .02), 0, 1) ** 2) * Math.min(1, (v.z - c.z) / r.z) ** 2; };
}
/** Cleans the edges of a head: the jaw runs into the neck; without hair the old hairline goes under the skull. */
function tidyHead(k: Kit, w: Who, bare: boolean): Warp {
  const S = SPOTS[w], h = k.head[w], skull = skullOf(k, w), fore = bare ? foreheadOf(k, w) : null, thin = neckSize(k.src[w], S.head[1]), ss = THREE.MathUtils.smoothstep, mask = skullMask(k, w);
  return (v) => { const ax = Math.abs(v.x - h.ear.x);
    if (fore) { const m = mask(v) * (1 - ss(ax, EARS, EARS + .006)); underSkull(v, skull, m); fore(v, m); }
    intoNeck(v, thin, (1 - ss(v.y, S.head[1] - .004, S.head[1] + .02)) * (1 - ss(v.z, h.ear.z + .035, h.ear.z + .055))); };
}
/** The round head under the hair. `under`: a hair model covers it, so the back stays well inside that hair. */
function scalp(k: Kit, w: Who, bare: boolean, under = false) { const { c, r } = skullOf(k, w), cy = c.y, g = new THREE.SphereGeometry(1, bare ? 96 : 40, bare ? 72 : 28); g.scale(r.x, r.y, r.z); if (under) { const P = g.attributes.position; for (let i = 0; i < P.count; i++) if (P.getZ(i) < 0) P.setZ(i, P.getZ(i) * .84); } { const P = g.attributes.position; for (let i = 0; i < P.count; i++) if (P.getY(i) < 0) { P.setY(i, P.getY(i) * 1.35); P.setZ(i, P.getZ(i) * (1 - .1 * Math.min(1, -P.getY(i) / .1))); } for (let i = 0; i < P.count; i++) P.setY(i, Math.max(P.getY(i), SPOTS[w].head[1] + .026 - cy)); if (bare) { const fore = foreheadOf(k, w), v = V(); for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).add(c); fore(v, 1); P.setZ(i, v.z - c.z); } } g.computeVertexNormals(); } g.translate(c.x, cy, c.z); g.deleteAttribute("uv"); return rigid(g, () => [5, 0, 0]); }
/** Depth of the middle of the bare neck. */
function neckZ(s: Src) { let lo = 9, hi = -9; for (let t = 0; t < s.tri.length; t++) if (s.tri[t] === 0) for (let c = 0; c < 3; c++) { const i = s.idx[t * 3 + c] * 3; if (Math.abs(s.pos[i]) < .05 && Math.abs(s.pos[i + 1] - s.at.neck.y - .022) < .016) { lo = Math.min(lo, s.pos[i + 2]); hi = Math.max(hi, s.pos[i + 2]); } } return (lo + hi) / 2; }
