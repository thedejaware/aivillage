import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Outfit } from "./look";
import { clean, PARTS, type Part, type Src } from "./segment";
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), ss = THREE.MathUtils.smoothstep, cl = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp;
/**
 * An outfit made in a clean T-pose, without bones. Because the pose is always the same, the bones are
 * placed by measuring, and every point gets its bones from its place on the body (no guessing by the 3D tool).
 */
export async function loadOutfit(who: Outfit, w: Src, ORDER: string[]): Promise<Src & { info: any }> {
  const g: any = await new GLTFLoader().loadAsync(`/characters/${who}.glb`); let mesh!: THREE.Mesh; g.scene.updateMatrixWorld(true); g.scene.traverse((o: any) => { if (o.isMesh) mesh = o; });
  const geo = mesh.geometry, P = geo.attributes.position, N = P.count, pos = new Float32Array(N * 3), v = V(), b = new THREE.Box3();
  for (let i = 0; i < N; i++) { v.fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld); v.toArray(pos, i * 3); b.expandByPoint(v); }
  // scale: ground at 0, arms at the woman's shoulder height
  let tip = 0, n = 0; for (let i = 0; i < N; i++) { if (Math.abs(pos[i * 3] - (b.min.x + b.max.x) / 2) > (b.max.x - b.min.x) * .36) { tip += pos[i * 3 + 1]; n++; } } if (who !== "dress") { /* the arms hang a little: measure near the shoulder */ let lo = 9, hi = -9; for (let i = 0; i < N; i++) { const q = Math.abs(pos[i * 3] - (b.min.x + b.max.x) / 2) / (b.max.x - b.min.x); if (q > .15 && q < .18) { lo = Math.min(lo, pos[i * 3 + 1]); hi = Math.max(hi, pos[i * 3 + 1]); } } tip = (lo + hi) / 2; n = 1; } const k = w.at.LeftArm.y / (tip / n - b.min.y), cx = (b.min.x + b.max.x) / 2;
  for (let i = 0; i < N; i++) { pos[i * 3] = (pos[i * 3] - cx) * k; pos[i * 3 + 1] = (pos[i * 3 + 1] - b.min.y) * k; pos[i * 3 + 2] *= k; }
  const tex = (mesh.material as any).map as THREE.Texture, im = tex.image as any, c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const x2 = c.getContext("2d")!; x2.drawImage(im, 0, 0); const img = x2.getImageData(0, 0, c.width, c.height);
  const idx = geo.index!.array, nT = idx.length / 3, tri = new Uint8Array(nT), rgb = new Float32Array(nT * 3), UV = geo.attributes.uv;
  for (let t = 0; t < nT; t++) { const s = [0, 0, 0]; for (const B of [[.34, .33, .33], [.6, .2, .2], [.2, .6, .2], [.2, .2, .6]]) { let u = 0, q = 0; for (let j = 0; j < 3; j++) { u += B[j] * UV.getX(idx[t * 3 + j]); q += B[j] * UV.getY(idx[t * 3 + j]); } const o = (cl(Math.floor(q * c.height), 0, c.height - 1) * c.width + cl(Math.floor(u * c.width), 0, c.width - 1)) * 4; for (let j = 0; j < 3; j++) s[j] += img.data[o + j] / 4; }
    rgb.set(s, t * 3); const y = (pos[idx[t * 3] * 3 + 1] + pos[idx[t * 3 + 1] * 3 + 1] + pos[idx[t * 3 + 2] * 3 + 1]) / 3, lum = (s[0] + s[1] + s[2]) / 3, mx = Math.max(...s), sat = (mx - Math.min(...s)) / (mx || 1);
    if (who !== "dress") tri[t] = PARTS.indexOf(label(s, lum, sat, y, w)); else tri[t] = PARTS.indexOf(y > w.at.Head.y && lum < 85 ? "hair" : y > .57 && y < 1.15 && Math.abs(pos[idx[t * 3] * 3]) < .26 ? "top" : y < .1 && sat < .3 ? "shoes" : y < w.at.Head.y && y > .3 && sat > .62 && s[1] < s[0] * .42 ? "top" : "skin"); }
  // measure: middle depth of the body at a height, of an arm at a distance
  const midZ = (f: (x: number, y: number, z: number) => boolean) => { let lo = 9, hi = -9, ly = 9, hy = -9; for (let i = 0; i < N; i++) { const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]; if (f(x, y, z)) { lo = Math.min(lo, z); hi = Math.max(hi, z); ly = Math.min(ly, y); hy = Math.max(hy, y); } } return [(lo + hi) / 2, (ly + hy) / 2, lo, hi]; };
  const span = (b.max.x - b.min.x) * k / 2, torso = (y: number) => midZ((x, yy) => Math.abs(x) < .08 && Math.abs(yy - y) < .025), arm = (s: number, x: number) => midZ((xx) => Math.abs(xx - s * x) < .018), leg = (s: number, y: number) => { const m = midZ((x, yy) => x * s > 0 && Math.abs(yy - y) < .02); return m[0]; };
  const at: Record<string, THREE.Vector3> = {}, W = w.at, front = (S: { pos: Float32Array }, y: number) => { let f = -9; for (let i = 0; i < S.pos.length / 3; i++) if (Math.abs(S.pos[i * 3]) < .025 && Math.abs(S.pos[i * 3 + 1] - y) < .02) f = Math.max(f, S.pos[i * 3 + 2]); return f; };
  const nz = front({ pos }, W.neck.y + .03) - (front(w, W.neck.y + .03) - W.neck.z), hz = torso(W.Hips.y + .1)[0];
  for (const o of ORDER) at[o] = W[o].clone(); ["Hips", "Spine02", "Spine01", "Spine", "neck"].forEach((o) => at[o].set(0, W[o].y, mix(hz, nz, cl((W[o].y - W.Hips.y) / (W.neck.y - W.Hips.y), 0, 1)))); for (const o of ["Head", "head_end", "headfront"]) at[o].set(0, W[o].y, W[o].z - W.neck.z + nz);
  const info: any = { k, span, nz, hz, box: [b.min.toArray(), b.max.toArray()] };
  for (const [S, s] of [["Left", 1], ["Right", -1]] as const) { const X = { Arm: who === "suit" ? W.LeftArm.x : .135, ForeArm: span * .50, Hand: span * .80, Hand_End: span * .985 }; for (const [o, x] of Object.entries(X)) { const m = arm(s, o === "Hand_End" ? span * .95 : x); at[S + o].set(s * x, m[1], m[0]); } at[S + "Arm"].y = W.LeftArm.y; at[S + "Arm"].z = at[S + "ForeArm"].z; at[S + "Shoulder"].set(s * .03, W.LeftArm.y, mix(at.Spine.z, at[S + "Arm"].z, .5));
    const fx = (y: number) => { const q: number[] = []; for (let i = 0; i < N; i++) if (pos[i * 3] * s > 0 && Math.abs(pos[i * 3 + 1] - y) < .02) q.push(pos[i * 3]); return (Math.min(...q) + Math.max(...q)) / 2; };
    at[S + "UpLeg"].set(fx(.5) * .9, W.LeftUpLeg.y, hz); at[S + "Leg"].set(fx(.45), W.LeftLeg.y - .01, leg(s, .45)); at[S + "Foot"].set(fx(.13), W.LeftFoot.y, leg(s, .15)); at[S + "ToeBase"].set(at[S + "Foot"].x * 1.1, .03, at[S + "Foot"].z + .09); at[S + "Toe_end"].set(at[S + "Foot"].x * 1.15, .03, at[S + "Foot"].z + .135); }
  // bones of every point, from where it is
  const J = new Uint16Array(N * 4), WW = new Float32Array(N * 4), id = (o: string) => ORDER.indexOf(o), lab = new Uint8Array(N); const srcLike = { geo, tri, idx, pos, rgb } as any as Src; clean(srcLike); for (let t = 0; t < nT; t++) for (let j = 0; j < 3; j++) lab[idx[t * 3 + j]] = tri[t];
  for (let i = 0; i < N; i++) { const x = pos[i * 3], y = pos[i * 3 + 1], ax = Math.abs(x), S = x > 0 ? "Left" : "Right", m: Record<string, number> = {}, add = (o: string, q: number) => { if (q > .001) m[o] = (m[o] ?? 0) + q; };
    const line = (L: string[], y0: number, q: number, soft = .05) => { let j = 0; while (j < L.length - 1 && y0 > at[L[j + 1]].y) j++; const up = j < L.length - 1 ? .5 * ss(y0, at[L[j + 1]].y - soft, at[L[j + 1]].y) : 0, dn = j > 0 ? .5 * (1 - ss(y0, at[L[j]].y, at[L[j]].y + soft)) : 0; add(L[j], q * (1 - up - dn)); if (up) add(L[j + 1], q * up); if (dn) add(L[j - 1], q * dn); };
    const armY = W.LeftArm.y, a = y > armY - .16 ? (who === "suit" ? ss(ax / at.LeftArm.x, .8 + .2 * ss(armY - y, -.02, .12), 1.14 + .28 * ss(armY - y, -.02, .12)) : who === "dress" ? ss(ax / at.LeftArm.x, .5 + .5 * ss(armY - y, -.02, .12), 1 + .42 * ss(armY - y, -.02, .12)) : ss(ax, .085 + .06 * ss(armY - y, .0, .12), .165 + .03 * ss(armY - y, 0, .12))) : 0;
    if (a > 0) { const e = ss(ax, at.LeftForeArm.x - .045, at.LeftForeArm.x + .045), h = ss(ax, at.LeftHand.x - .03, at.LeftHand.x + .02); add(S + "Arm", a * (1 - e)); add(S + "ForeArm", a * e * (1 - h)); add(S + "Hand", a * e * h); }
    const r = 1 - a; if (r > 0) { if (who !== "dress" && y < W.Hips.y + .05 && y > W.LeftLeg.y + .1) { const th = ss(W.Hips.y + .05 - y, 0, .15), l = ss(x, -.022, .022); add("Hips", r * (1 - th)); add("LeftUpLeg", r * th * l); add("RightUpLeg", r * th * (1 - l)); }
      else if (y >= W.Hips.y) { const sh = .45 * ss(ax, .04, .11) * ss(y, W.Spine.y - .09, W.Spine.y); add(S + "Shoulder", r * sh); line(["Hips", "Spine02", "Spine01", "Spine", "neck", "Head"], y, r * (1 - sh)); }
      else if (who === "dress" && lab[i] === 2) { const t = cl((W.Hips.y - y) / (W.Hips.y - W.LeftLeg.y), 0, 1), th = mix(.9, .97, ss(pos[i * 3 + 2], -.08, .04)) * ss(t, 0, .55), l = ss(x, -.05, .05); add("Hips", r * (1 - th)); add("LeftUpLeg", r * th * l); add("RightUpLeg", r * th * (1 - l)); }
      else { const kn = 1 - ss(y, W.LeftLeg.y - .05, W.LeftLeg.y + .05), an = 1 - ss(y, W.LeftFoot.y - .03, W.LeftFoot.y + .03), to = an * ss(pos[i * 3 + 2], at[S + "ToeBase"].z - .02, at[S + "ToeBase"].z + .02); add(S + "UpLeg", r * (1 - kn)); add(S + "Leg", r * kn * (1 - an)); add(S + "Foot", r * an * (1 - to)); add(S + "ToeBase", r * to); } }
    const top = Object.entries(m).sort((p, q) => q[1] - p[1]).slice(0, 4), sum = top.reduce((q, p) => q + p[1], 0) || 1; top.forEach(([o, q], j) => { J[i * 4 + j] = id(o); WW[i * 4 + j] = q / sum; }); }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(J, 4)); geo.setAttribute("skinWeight", new THREE.BufferAttribute(WW, 4));
  return { who, geo, mesh: mesh as any, names: ORDER, bindWorld: [], inv: [], tex, img, tri, idx, at, pos, rgb, info };
}
/** Hair, skin or cloth, by the colour of the picture. "top" is every piece of clothing, shoes too: the pixels decide what gets a new colour. */
function label([r, g, b]: number[], lum: number, sat: number, y: number, w: Src): Part {
  const blue = b > r * 1.3 && sat > .25 && b > 55, red = g < r * .5 && sat > .5 && r > 70;
  if (y > w.at.neck.y - .05 && lum < 75 && !blue && !red) return "hair";
  if (y > w.at.Head.y && !blue && !red) return "skin";
  return y > .12 && r > g && g >= b && sat > .2 && g > r * .5 ? "skin" : "top";
}
