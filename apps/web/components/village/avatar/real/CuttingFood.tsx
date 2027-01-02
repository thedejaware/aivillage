"use client";

/**
 * The food a realistic cook cuts: a vegetable on the board that gets shorter with every cut, its slices,
 * and the plate they are pushed to. Runs on the same clock as the knife (`cutAt`), so they always meet.
 */
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { DishLook } from "@aivillage/shared";
import { geo, mat } from "../assets";
import type { AvatarPose } from "../types";
import { BOARD, CUTS, SLICE_PLATE_X, cutAt, sliceSlot } from "./reach";

/** what goes under the knife for each dish: skin, inside, thickness */
const FOOD: Record<DishLook, { skin: string; flesh: string; r: number }> = {
  salad: { skin: "#3f7d34", flesh: "#d3e6a4", r: 0.015 },
  plate: { skin: "#3f7d34", flesh: "#d3e6a4", r: 0.015 },
  chicken: { skin: "#e07b2c", flesh: "#f0963f", r: 0.0125 },
  steak: { skin: "#e9dcc3", flesh: "#f7f0df", r: 0.016 },
  pasta: { skin: "#c93a2b", flesh: "#e4604a", r: 0.0165 },
  burger: { skin: "#c93a2b", flesh: "#e4604a", r: 0.0165 },
  dessert: { skin: "#e8c53c", flesh: "#f8eec0", r: 0.0135 },
  drink: { skin: "#e8c53c", flesh: "#f8eec0", r: 0.0135 }
};
const side = () => geo("cut:side", () => new THREE.CylinderGeometry(1, 1, 1, 22, 1, true).rotateZ(Math.PI / 2));
const round = () => geo("cut:end", () => new THREE.SphereGeometry(1, 20, 12));
const face = () => geo("cut:face", () => new THREE.CircleGeometry(1, 22).rotateY(-Math.PI / 2));
const slice = () => geo("cut:slice", () => new THREE.CylinderGeometry(1, 1, 1, 20).rotateZ(Math.PI / 2));
const plate = () => geo("cut:plate", () => new THREE.LatheGeometry([[0, 0], [0.036, 0], [0.056, 0.007], [0.057, 0.009], [0.036, 0.0035], [0, 0.003]].map(([x, y]) => new THREE.Vector2(x, y)), 36));
/** where slice j lies on the plate: a loose heap */
const heap = (j: number, out: THREE.Vector3) => { const a = j * 2.4, d = 0.026 * Math.sqrt((j % 7) / 7); return out.set(SLICE_PLATE_X + Math.cos(a) * d, 0.0005 + (j % 3) * 0.006, BOARD.z + Math.sin(a) * d); };

export function CuttingFood({ pose, size }: { pose: () => AvatarPose; size: number }) {
  const root = useRef<THREE.Group>(null), body = useRef<THREE.Group>(null), tube = useRef<THREE.Mesh | null>(null), cut = useRef<THREE.Mesh | null>(null), end = useRef<THREE.Mesh | null>(null);
  const slices = useRef<(THREE.Group | null)[]>([]), pile = useRef<(THREE.Group | null)[]>([]), skins = useRef<THREE.Mesh[]>([]), fleshes = useRef<THREE.Mesh[]>([]);
  const ids = useMemo(() => Array.from({ length: CUTS }, (_, i) => i + 1), []), look = useRef(""), spot = useMemo(() => new THREE.Vector3(), []);
  const add = (l: React.RefObject<THREE.Mesh[]>) => (m: THREE.Mesh | null) => { if (m && !l.current!.includes(m)) l.current!.push(m); };

  useFrame(() => {
    const g = root.current, p = pose();
    if (!g) return;
    g.visible = p.anim === "chop" && !p.walking;
    if (!g.visible) { look.current = ""; return; }
    const id = p.dish ?? "plate", f = FOOD[id] ?? FOOD.plate;
    if (id !== look.current) {
      look.current = id;
      for (const m of skins.current) m.material = mat(f.skin, { rough: 0.5 });
      for (const m of fleshes.current) m.material = mat(f.flesh, { rough: 0.55 });
    }
    const c = cutAt(p.animTime), r = f.r, L = c.length - r * 0.8;
    body.current!.position.set(c.end + 0.1 * c.bring, BOARD.y + r + 0.05 * Math.sin(Math.PI * c.bring), BOARD.z);
    tube.current!.scale.set(L, r, r); tube.current!.position.x = L / 2;
    end.current!.scale.set(r * 0.8, r, r); end.current!.position.x = L;
    cut.current!.scale.setScalar(r);
    ids.forEach((j) => {
      const s = slices.current[j - 1]!, h = pile.current[j - 1]!;
      s.visible = j <= c.slices; h.visible = p.animTime > 6 || c.push === -Infinity;
      s.scale.set(1, r, r); h.scale.set(1, r, r);
      heap(j, spot); h.position.set(spot.x, BOARD.y - 0.012 + 0.008 + spot.y, spot.z); h.rotation.set(0, j, Math.PI / 2 + 0.25 * Math.sin(j * 5));
      if (!s.visible) return;
      // a slice falls over to the right when it is cut; later the blade pushes it to the plate
      const x = sliceSlot(j), v = c.push < x ? Math.min(1, (x - c.push) / (x - SLICE_PLATE_X - 0.038)) : 0, lean = j === c.slices && c.cutting ? 0.35 : 0.95;
      s.position.set(THREE.MathUtils.lerp(x - 0.011, spot.x, v), BOARD.y + r * Math.cos(lean) + 0.003 + spot.y * v, THREE.MathUtils.lerp(BOARD.z + 0.003 * Math.sin(j * 7), spot.z, v));
      s.rotation.set(0, j * v, lean + (Math.PI / 2 - lean) * v);
    });
  });

  return (
    <group ref={root} scale={1 / size} visible={false}>
      <group ref={body}>
        <mesh ref={(m) => { tube.current = m; add(skins)(m); }} geometry={side()} castShadow />
        <mesh ref={(m) => { end.current = m; add(skins)(m); }} geometry={round()} castShadow />
        <mesh ref={(m) => { cut.current = m; add(fleshes)(m); }} geometry={face()} />
      </group>
      {[slices, pile].map((list, k) => ids.map((j) => (
        <group key={`${k}-${j}`} ref={(o) => { list.current[j - 1] = o; }}>
          <mesh ref={add(skins)} geometry={slice()} scale={[0.0058, 1, 1]} castShadow />
          <mesh ref={add(fleshes)} geometry={slice()} scale={[0.0066, 0.9, 0.9]} />
        </group>
      )))}
      <mesh geometry={plate()} position={[SLICE_PLATE_X, BOARD.y - 0.012, BOARD.z]} material={mat("#f4f1ea", { rough: 0.35, side: THREE.DoubleSide })} receiveShadow />
    </group>
  );
}
