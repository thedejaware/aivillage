import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { fillHole, insideHole, intoNeck, neckSize, neckline, underSkull, rounder, smoothAround } from "../../components/village/avatar/real/neck";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe("clean surfaces", () => {
  it("smooths a ragged edge but keeps its size", () => {
    const rough = Array.from({ length: 40 }, (_, i) => 0.06 + (i % 2 ? 0.01 : -0.01)), s = smoothAround(rough, 4);
    for (const v of s) expect(v).toBeCloseTo(0.06, 5);
  });

  it("measures the whole neck when a collar hides its back", () => {
    // skin in front (z 0.02) at every height; behind (z -0.07) only above the collar
    const pos: number[] = [], chin = 1.4, tri = (x: number, y: number, z: number) => pos.push(x, y, z, -x, y, z, 0, y + 0.004, z);
    for (let y = chin - 0.08; y < chin; y += 0.006) { tri(0.05, y, 0.02); if (y > chin - 0.035) tri(0.04, y, -0.07); }
    const s = { pos: new Float32Array(pos), idx: Array.from({ length: pos.length / 3 }, (_, i) => i), tri: new Uint8Array(pos.length / 9) } as never, n = neckSize(s, chin);
    expect(n.x).toBeCloseTo(0.05, 3);
    expect(n.z).toBeCloseTo(0.045, 3);
    expect(n.cz).toBeCloseTo(-0.025, 3);
  });

  it("tucks the old hair edge under the skull, but leaves the face alone", () => {
    const skull = { c: V(0, 1.5, 0), r: V(0.08, 0.1, 0.1) }, edge = V(0.02, 1.57, 0.09), face = V(0.02, 1.57, 0.09);
    const deep = (v: THREE.Vector3) => Math.hypot(v.x / 0.08, (v.y - 1.5) / 0.1, v.z / 0.1);
    expect(deep(edge)).toBeGreaterThan(1.1); // sticks out before
    underSkull(edge, skull, 1);
    expect(deep(edge)).toBeLessThan(1);
    expect(deep(edge)).toBeGreaterThan(0.95); // just below the surface
    underSkull(face, skull, 0);
    expect(face.toArray()).toEqual([0.02, 1.57, 0.09]);
  });

  it("bends the skin under the jaw into the neck", () => {
    const thin = { x: 0.05, z: 0.045, cz: -0.02 }, out = V(0.08, 1.4, -0.02), inside = V(0.01, 1.4, -0.02);
    intoNeck(out, thin, 1); intoNeck(inside, thin, 1);
    expect(out.x).toBeLessThan(0.05);
    expect(inside.x).toBeCloseTo(0.01, 6);
  });

  it("finds the neckline by the chin, and says so when there is none", () => {
    // a ring of cloth triangles at 1.37 with skin triangles inside it, chin at 1.45
    const pos: number[] = [], tri: number[] = [], nb: number[][] = [], n = 40;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2, p = (r: number, q: number, y: number) => [Math.cos(q) * r, y, Math.sin(q) * r]; pos.push(...p(0.07, a, 1.37), ...p(0.07, b, 1.37), ...p(0.08, a, 1.36), ...p(0.07, a, 1.37), ...p(0.07, b, 1.37), ...p(0.06, a, 1.38)); tri.push(2, 0); nb.push([i * 2 + 1], [i * 2]); }
    const s = { pos: new Float32Array(pos), idx: Array.from({ length: pos.length / 3 }, (_, i) => i), tri: new Uint8Array(tri), at: { neck: V(0, 1.3, 0), Spine: V(0, 1.2, 0) } } as never;
    const ring = neckline(s, nb, 1.45)!;
    for (let i = 0; i < 40; i++) { expect(ring.y[i]).toBeCloseTo(1.3667, 2); expect(ring.r[i]).toBeGreaterThan(0.06); }
    expect(neckline(s, nb, 1.9)).toBeNull();
  });

  it("turns a rough ball into a rounder one", () => {
    const ball = new THREE.IcosahedronGeometry(1, 1), P = ball.attributes.position;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", P); g.setAttribute("normal", P.clone()); g.setIndex(Array.from({ length: P.count }, (_, i) => i));
    const off = (x: THREE.BufferGeometry) => { const p = x.attributes.position, ix = x.index!.array; let m = 0; for (let t = 0; t < ix.length; t += 3) m = Math.max(m, 1 - V(0, 0, 0).add(V(p.getX(ix[t]), p.getY(ix[t]), p.getZ(ix[t]))).add(V(p.getX(ix[t + 1]), p.getY(ix[t + 1]), p.getZ(ix[t + 1]))).add(V(p.getX(ix[t + 2]), p.getY(ix[t + 2]), p.getZ(ix[t + 2]))).multiplyScalar(1 / 3).length()); return m; };
    const r = rounder(g);
    expect(r.index!.count).toBe(g.index!.count * 4);
    expect(off(r)).toBeLessThan(off(g) * 0.45);
  });

  it("a thin neck gets wide at the collar, so that nobody looks into the clothes", () => {
    const ring = { cx: 0, cz: 0, r: Array(40).fill(0.08), y: Array(40).fill(1.3) }, at = (y: number, r = 0.05) => { const v = fillHole(V(r, y, 0), ring, 0); return Math.hypot(v.x, v.z); };
    expect(at(1.3)).toBeGreaterThan(0.075);
    expect(at(1.28)).toBeLessThan(0.08); // stays inside the cloth
    expect(at(1.32)).toBeGreaterThan(0.05);
    expect(at(1.32)).toBeLessThan(at(1.305)); // a soft slope
    expect(at(1.36)).toBeCloseTo(0.05); // the neck itself stays thin
    expect(at(1.28, 0.1)).toBeLessThan(0.08); // shoulders of the head model go in
    expect(at(1.36, 0.1)).toBeCloseTo(0.1); // the jaw stays
  });

  it("a neck behind the middle of the collar still spreads to all sides", () => {
    const ring = { cx: 0, cz: 0.05, r: Array(40).fill(0.08), y: Array(40).fill(1.3) };
    expect(fillHole(V(0, 1.29, 0.04), ring, 0).z).toBeCloseTo(0.05 + 0.078); // its front goes to the front
    expect(fillHole(V(0, 1.29, -0.04), ring, 0).z).toBeCloseTo(0.05 - 0.078);
  });

  it("finds the scraps of cloth inside the neck hole", () => {
    const ring = { cx: 0, cz: 0, r: Array(40).fill(0.08), y: Array(40).fill(1.3) };
    expect(insideHole(V(0.05, 1.31, 0), ring)).toBe(true);
    expect(insideHole(V(0, 1.29, -0.06), ring)).toBe(true);
    expect(insideHole(V(0, 1.33, 0.14), ring)).toBe(true); // a bit of the chin with the colour of the shirt
    expect(insideHole(V(0.082, 1.3, 0), ring)).toBe(false); // the edge itself
    expect(insideHole(V(0.05, 1.2, 0), ring)).toBe(false); // the shirt below
  });
});
