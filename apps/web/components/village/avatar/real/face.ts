/**
 * The Face tab on a realistic head. The head of the model stays one mesh with one picture; the choices
 * become a few numbers. The vertex shader bends the shape (jaw, eyes, nose, mouth), the pixel shader
 * paints what has a colour (iris, brows, lips, blush, stubble), and a beard grows in thin layers.
 * All places are measured on the models, in metres, before any bending ("rest" coordinates).
 */
import * as THREE from "three";
import { EYE_COLORS, HAIR_COLORS, LIP_COLORS, colorHex, type Appearance } from "@aivillage/shared";
import type { Who } from "./look";

type N4 = [number, number, number, number];
export interface FaceSettings {
  /** jaw width, chin length (m), jaw corner, cheek width: 0 = as the model */
  shape: N4;
  /** the whole head: wider, higher, wider forehead; the hair follows */
  skull: [number, number, number];
  /** width, height, tilt (radians, outer corner up), heavy upper lid 0..1 */
  eye: N4;
  /** width, up (m), tip forward (m), bridge (m) */
  nose: N4;
  /** width, thickness of the lips, corners (0 = the model's smile, -1 = straight), one side up */
  mouth: N4;
  /** thickness, more arch (m), flatter 0..1, rough 0..1 */
  brow: N4;
  iris: string; browColor: string;
  lip: string; lipAmount: number;
  blush: number; lashes: number;
  beard: number; beardLength: number; beardColor: string;
  /** resting lids 0..1 and one closed eye */
  lids: number; wink: number;
  /** resting mouth open 0..1, tongue out, eyes smiling closed */
  open: number; tongue: number; happy: number;
  /** brows: up (m), inner ends up (m), one brow up (m) */
  brows: [number, number, number];
}

const SHAPE: Record<string, N4> = { oval: [0, 0, 0, 0], round: [0.13, -0.009, 0.02, 0.15], heart: [-0.2, 0.004, -0.1, 0.1], square: [0.14, 0.002, 0.06, 0.02], long: [-0.08, 0.02, 0.02, -0.08], soft: [0.15, -0.005, 0.03, 0.02] };
const SKULL: Record<string, [number, number, number]> = { oval: [0, 0, 0], round: [0.07, -0.05, 0], heart: [0.03, 0.01, 0.07], square: [0.05, -0.01, 0.03], long: [-0.07, 0.07, 0], soft: [0.01, 0, -0.06] };
const EYE: Record<string, N4> = { almond: [1, 1, 0, 0], round: [0.96, 1.34, -0.06, 0], wide: [1.26, 1.36, 0, 0], narrow: [1.06, 0.66, 0.05, 0], upturned: [1.06, 0.95, 0.32, 0], hooded: [1.03, 0.9, -0.1, 0.42] };
const NOSE: Record<string, N4> = { straight: [1, 0, 0, 0], button: [0.86, 0.013, 0.002, -0.008], small: [0.6, 0.004, -0.01, -0.003], round: [1.5, 0.001, 0.01, -0.004], wide: [1.85, -0.001, -0.002, 0], pointed: [0.58, -0.006, 0.018, 0.008] };
const MOUTH: Record<string, [number, number]> = { natural: [1, 1], small: [0.66, 1.05], wide: [1.32, 1], full: [1.02, 1.95], thin: [1.04, 0.4] };
const BROW: Record<string, N4> = { natural: [0.85, 0, 0, 0.35], thin: [0.4, 0.001, 0, 0.1], arched: [0.7, 0.008, 0, 0.2], straight: [0.95, 0, 1, 0.3], thick: [1.4, 0, 0, 0.35], bushy: [1.75, 0, 0.4, 1] };
const LASH: Record<string, number> = { none: 0, natural: 1, long: 2 };
const BLUSHES: Record<string, number> = { none: -1, soft: 0, rosy: 1 };
export const BEARDS: Record<string, [kind: number, length: number]> = { none: [0, 0], stubble: [1, 0], moustache: [2, 0.006], goatee: [3, 0.008], short_beard: [4, 0.0055], full_beard: [5, 0.014] };
interface Mood { curve: number; skew?: number; lids?: number; wink?: number; eyes?: number; blush?: number; open?: number; tongue?: number; happy?: number; brows?: [number, number, number] }
/** resting mood: corners of the mouth, one side up, lids, bigger eyes, open mouth, tongue, brows */
const MOOD: Record<string, Mood> = {
  smile: { curve: 0.3 }, calm: { curve: -0.55, lids: 0.34 }, cheeky: { curve: 0.15, skew: 0.5, tongue: 1, brows: [0, 0, 0.007] }, sleepy: { curve: -0.8, lids: 0.68, open: 0.28, brows: [0.003, 0.002, 0] },
  bright: { curve: 0.35, eyes: 0.16, open: 0.85, brows: [0.006, 0, 0] }, serious: { curve: -1.35, lids: 0.2, brows: [-0.004, -0.0065, 0] },
  shy: { curve: -0.1, blush: 1, happy: 1, brows: [0.002, 0.004, 0] }, wink: { curve: 0.4, skew: 0.45, wink: 1, open: 0.35, brows: [0, 0, -0.004] }
};
/** what a movement does to the mouth (added to the resting mood) */
export const MOUTH_MOOD = { base: { curve: 0, pucker: 0 }, flat: { curve: -1, pucker: 0 }, frown: { curve: -1.9, pucker: 0 }, pucker: { curve: -0.8, pucker: 1 } } as const;

export function faceSettings(a: Appearance): FaceSettings {
  const mood = MOOD[a.face] ?? MOOD.smile, eye = EYE[a.eyeShape] ?? EYE.almond, big = 1 + (mood.eyes ?? 0), [kind, length] = BEARDS[a.facialHair] ?? BEARDS.none, b = BROW[a.brows] ?? BROW.natural;
  const hair = colorHex(HAIR_COLORS, a.hairColor), [mw, mh] = MOUTH[a.mouth] ?? MOUTH.natural;
  return {
    shape: SHAPE[a.faceShape] ?? SHAPE.oval, skull: SKULL[a.faceShape] ?? SKULL.oval, eye: [eye[0] * (1 + (big - 1) / 2), eye[1] * big, eye[2], eye[3]], nose: NOSE[a.nose] ?? NOSE.straight,
    mouth: [mw, mh, mood.curve, mood.skew ?? 0], brow: b,
    iris: colorHex(EYE_COLORS, a.eyeColor), browColor: hair, lip: colorHex(LIP_COLORS, a.lipColor), lipAmount: a.lipColor === "natural" || !LIP_COLORS.some((l) => l.id === a.lipColor) ? 0 : 0.8,
    blush: (BLUSHES[a.blush] ?? 0) + (mood.blush ?? 0), lashes: LASH[a.lashes] ?? 1, beard: kind, beardLength: length, beardColor: hair, lids: mood.lids ?? 0, wink: mood.wink ?? 0,
    open: mood.open ?? 0, tongue: mood.tongue ?? 0, happy: mood.happy ?? 0, brows: mood.brows ?? [0, 0, 0]
  };
}

// ---------------- where things are on the two heads ----------------

interface Spots {
  /** eyes: x, y, half width, half height; iris: x, y, radius; mouth: x, y of the middle, half width, how far the corners go up */
  l: N4; r: N4; il: N4; ir: N4; m: N4;
  /** lips above and below the mouth line */
  lips: [number, number];
  /** brow: x and y of the inner end, x and y of the outer end */
  bl: N4; br: N4; brow: [half: number, arch: number];
  /** middle x, chin y, nose tip y, half width of the jaw */
  head: N4;
  lid: string; lip: string; skin: string;
  /** the picture already has stubble */
  stubble: boolean;
}
export const SPOTS: Record<Who, Spots> = {
  man: {
    l: [-0.0352, 1.5456, 0.0178, 0.0092], r: [0.0355, 1.5456, 0.0178, 0.0092], il: [-0.033, 1.5461, 0.0094, 0], ir: [0.0328, 1.5461, 0.0094, 0], m: [0, 1.4716, 0.04, 0.0125], lips: [0.003, 0.0052],
    bl: [-0.0125, 1.5754, -0.0635, 1.5636], br: [0.0125, 1.5754, 0.063, 1.5636], brow: [0.0062, 0.006], head: [0, 1.417, 1.506, 0.072], lid: "#eba283", lip: "#c9705c", skin: "#efa78b", stubble: true
  },
  woman: {
    l: [-0.047, 1.4907, 0.0225, 0.0125], r: [0.0375, 1.4914, 0.023, 0.0123], il: [-0.043, 1.489, 0.0107, 0], ir: [0.0325, 1.4897, 0.0107, 0], m: [-0.0045, 1.4172, 0.0356, 0.0145], lips: [0.0066, 0.0098],
    bl: [-0.021, 1.5159, -0.0705, 1.5114], br: [0.01, 1.5164, 0.0628, 1.5159], brow: [0.0044, 0.0055], head: [-0.003, 1.381, 1.447, 0.07], lid: "#e9ae95", lip: "#d8706c", skin: "#eeb59e", stubble: false
  },
  dress: {
    l: [-0.0413, 1.5593, 0.02, 0.0113], r: [0.0418, 1.5593, 0.0205, 0.0113], il: [-0.0393, 1.5605, 0.0106, 0], ir: [0.0368, 1.5597, 0.0106, 0], m: [-0.0003, 1.488, 0.0348, 0.0142], lips: [0.0083, 0.0095],
    bl: [-0.0175, 1.59, -0.0663, 1.5838], br: [0.0165, 1.59, 0.065, 1.5828], brow: [0.0048, 0.0056], head: [0, 1.452, 1.5175, 0.066], lid: "#dea58c", lip: "#cf6a63", skin: "#e2b096", stubble: false
  },
  overalls: {
    l: [-0.0405, 1.5213, 0.0198, 0.0108], r: [0.0405, 1.5212, 0.0198, 0.011], il: [-0.0368, 1.5214, 0.0105, 0], ir: [0.0363, 1.522, 0.0104, 0], m: [0, 1.4488, 0.036, 0.0131], lips: [0.0088, 0.0102],
    bl: [-0.0163, 1.5548, -0.0637, 1.5488], br: [0.0155, 1.5532, 0.063, 1.5475], brow: [0.0052, 0.0052], head: [0, 1.413, 1.479, 0.065], lid: "#e8a78c", lip: "#de7368", skin: "#ecb094", stubble: false
  },
  hoodie: {
    l: [-0.0378, 1.5303, 0.018, 0.0115], r: [0.0378, 1.5303, 0.018, 0.0115], il: [-0.0345, 1.5305, 0.0103, 0], ir: [0.0345, 1.5305, 0.0103, 0], m: [-0.0005, 1.4608, 0.032, 0.006], lips: [0.006, 0.0115],
    bl: [-0.0168, 1.5638, -0.0625, 1.557], br: [0.0155, 1.5635, 0.062, 1.557], brow: [0.0053, 0.0062], head: [0, 1.4188, 1.488, 0.062], lid: "#95634b", lip: "#a85a4c", skin: "#9e6a50", stubble: false
  },
  suit: {
    l: [-0.0335, 1.5505, 0.0157, 0.0083], r: [0.0317, 1.5505, 0.0155, 0.0083], il: [-0.032, 1.5505, 0.0087, 0], ir: [0.0288, 1.5507, 0.0087, 0], m: [-0.0001, 1.4805, 0.0335, 0.0115], lips: [0.0068, 0.0098],
    bl: [-0.0155, 1.5783, -0.0595, 1.57], br: [0.0118, 1.5783, 0.0588, 1.57], brow: [0.0055, 0.0047], head: [0, 1.43, 1.505, 0.064], lid: "#eca383", lip: "#ee8a74", skin: "#f0ae8c", stubble: false
  }
};

// ---------------- shaders ----------------

const UNIFORMS = "uniform vec4 uEL, uER, uM, uFace, fShape, fEye, fNose, fMouth, fMood;\n";
/** The shape of the whole skull: the hair and the scalp use it too. fSkull: width, height, forehead. */
export const SKULL_VERTEX = `
uniform vec4 fHead, fSkull; uniform float fEyeY;
vec3 bendSkull(vec3 p) { float up = smoothstep(fHead.y - .03, fHead.y + .02, p.y), f = smoothstep(fEyeY - .01, fEyeY + .05, p.y) * (1. - .5 * smoothstep(fEyeY + .07, fEyeY + .14, p.y)); p.x = fHead.x + (p.x - fHead.x) * (1. + fSkull.x * up + fSkull.z * f); p.y += max(0., p.y - fEyeY) * fSkull.y; return p; }
`;
/** uFace: x blink, y happy eyes, z mouth open, w where the front of the face starts; fMood: x corners, y pucker, z wink, w unused */
export const FACE_VERTEX = UNIFORMS + SKULL_VERTEX + `
vec2 eyeBend(vec2 q, vec4 e, float side) { vec2 d = q - e.xy; float k = length(d / vec2(e.z * 2., e.w * 2.5)); if (k >= 1.) return vec2(0.); float w = 1. - smoothstep(.45, 1., k), a = fEye.z * side, c = cos(a), s = sin(a); vec2 t = d * fEye.xy; t = vec2(c * t.x - s * t.y, s * t.x + c * t.y); return (t - d) * w; }
vec3 bendFace(vec3 p) {
  float fr = smoothstep(uFace.w - .01, uFace.w + .02, p.z), X = p.x - fHead.x, eyeY = (uEL.y + uER.y) * .5, my = uM.y; vec3 o = p;
  float low = (1. - smoothstep(my, eyeY, p.y)) * smoothstep(fHead.y - .022, fHead.y + .002, p.y), corner = exp(-pow((p.y - my + .002) / .03, 2.)), cheek = exp(-pow((p.y - fHead.z) / .028, 2.));
  float jawOnly = smoothstep(uFace.w - .09, uFace.w - .015, p.z) * smoothstep(.02, .045, abs(X) + max(0., p.z - uFace.w) * 1.2); // the neck behind it keeps its width
  o.x += X * (fShape.x * low + fShape.z * corner + fShape.w * cheek) * jawOnly;
  o.y -= fShape.y * (1. - smoothstep(fHead.y, my, p.y)) * smoothstep(fHead.y - .05, fHead.y - .01, p.y);
  if (fr <= 0.) return bendSkull(o);
  o.xy += fr * (eyeBend(p.xy, uEL, -1.) + eyeBend(p.xy, uER, 1.));
  vec2 n = vec2(X / .027, (p.y - fHead.z) / .024); float nw = exp(-dot(n, n)) * fr, tip = exp(-dot(n, n) * 2.2) * fr, br = exp(-pow(X / .01, 2.) - pow((p.y - fHead.z - .022) / .014, 2.)) * fr;
  o.x += X * (fNose.x - 1.) * nw; o.y += fNose.y * nw; o.z += fNose.z * tip + fNose.w * br;
  float mx = p.x - uM.x, t = mx / uM.z, line = my + uM.w * .74 * t * t, dy = p.y - line, mw = (1. - smoothstep(.95, 1.55, abs(t))) * (1. - smoothstep(.014, .034, abs(dy))) * fr, lp = (1. - smoothstep(.9, 1.2, abs(t))) * (1. - smoothstep(.009, .02, abs(dy))) * fr;
  o.x += mx * (fMouth.x * (1. - .42 * fMood.y) - 1.) * mw; o.y += dy * (fMouth.y * (1. + .5 * fMood.y) - 1.) * lp; float tt = clamp(t, -1.25, 1.25);
  o.y += uM.w * mw * ((fMouth.z + fMood.x) * (tt * tt - .12) + fMouth.w * tt * .8); o.z += .005 * fMood.y * lp; return bendSkull(o); }
`;

/** Where hair grows on a face (needs the face uniforms, fLip and fPaint). */
export const BEARD_PLACE = `
float mouthLine(float x) { float t = (x - uM.x) / uM.z; return uM.y + uM.w * .74 * min(t * t, 1.6); }
/** > 0 where hair grows, for a kind of beard; the number is about the distance to its edge in units of 4 mm */
float beardAt(vec3 p, float kind) {
  float a = abs(p.x - fHead.x), hw = uM.z, my = uM.y, t = (p.x - uM.x) / hw, line = mouthLine(p.x);
  float mLow = line + fLip.x * .8 + .0015 - .005 * smoothstep(.7, 1.1, abs(t)), mTop = line + fLip.x * .8 + .0015 + .0125 * sqrt(max(0., 1. - pow(abs(t) / 1.12, 2.))), must = abs(t) > 1.12 ? -3. : min(p.y - mLow, mTop - p.y) / .003;
  float back = smoothstep(uFace.w + .04, uFace.w - .03, p.z), low = mix(fHead.y - .014, my + .012, back * back); // the edge under the jaw goes up to the ear
  float under = line - fLip.y * pow(max(0., 1. - t * t), .5) - .0035, top = mix(under, my + .05, smoothstep(hw * 1.02, fHead.w * 1.02, a)), ear = (p.z - uFace.w + .047 - .012 * smoothstep(my + .01, my + .05, p.y)) / .006, jaw = min(min((top - p.y) / .004, (p.y - low) / .005), ear);
  float link = min((1.3 - abs(t)) / .1, min((abs(t) - 1.0) / .05, min((line + .006 - p.y) / .003, (p.y - my + .016) / .003))); // the corners of the mouth
  vec2 q = vec2(a / (hw * 1.2), (p.y - (my + fHead.y) * .5 - .001) / ((my - fHead.y) * .5 + .016)); float chin = min(min((1. - length(q)) * 14., (under - p.y) / .003), (p.z - uFace.w - .028) / .004);
  if (kind < 1.5) return max(must * .8, jaw); if (kind < 2.5) return must; if (kind < 3.5) return max(must, max(chin, link)); return max(max(must, jaw), link); }
`;
export const FACE_PIXEL = UNIFORMS + `
uniform vec4 fHead, fBrow2; uniform vec4 fIL, fIR, fBL, fBR, fBrow, fBrow0, fLip; uniform vec3 uLid, uLip, fSkin, fIris, fBrowC, fBeardC; uniform vec4 fPaint; // blush, lashes, beard kind, picture has stubble
float luma(vec3 c) { return dot(c, vec3(.3, .59, .11)); }
float h31(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); vec2 e = vec2(0., 1.); return mix(mix(mix(h31(i), h31(i + e.yxx), f.x), mix(h31(i + e.xyx), h31(i + e.yyx), f.x), f.y), mix(mix(h31(i + e.xxy), h31(i + e.yxy), f.x), mix(h31(i + e.xyy), h31(i + e.yyy), f.x), f.y), f.z); }
${BEARD_PLACE}vec3 eyeLid(vec3 c, vec4 e, vec3 tn, float wink) { float bl = max(uFace.x, wink), b = max(max(bl, uFace.y), fEye.w); if (b < .01) return c; float u = (vB.x - e.x) / e.z, y = (vB.y - e.y) / e.w, a = 1. - u * u; if (a <= 0. || abs(y) > 1.25) return c; bl = max(bl, fEye.w);
  float s = sqrt(a), aa = .09; float edge = mix(mix(1.2, -.62, bl) * s, .95 * a - .45, uFace.y); bool inside = abs(y) < 1.22 * s;
  if (inside && (y > edge || uFace.y > .5)) c = mix(c, uLid * tn, smoothstep(0., .12, a)); float w = .17; float line = 1. - smoothstep(w - aa, w + aa, abs(y - edge)); return mix(c, vec3(.018, .010, .008), line * smoothstep(0., .1, a) * smoothstep(.05, .2, b)); }
vec3 mouthOpen(vec3 c, vec3 tn) { float o = uFace.z; if (o < .02) return c; float hw = uM.z * mix(.86, .78, o), u = (vB.x - uM.x) / hw, a = 1. - u * u; if (a <= 0.) return c; float top = uM.y + uM.w * .74 * u * u + .0012, dep = o * .021 * pow(a, .8), d = top - vB.y;
  float lip = .0042 * sqrt(a); if (d > dep && d < dep + lip) return mix(c, mix(uLip * mix(vec3(1.), tn, .6), fLip.rgb * 0. + fLipC, fLip.w), smoothstep(dep + lip, dep + lip * .6, d)); if (d < 0. || d > dep) return c;
  vec3 m = vec3(.07, .012, .014); m = mix(m, vec3(.5, .1, .09), smoothstep(.5, .75, d / max(dep, 1e-4)) * step(.3, o)); if (d < min(.0052, dep * .42)) m = vec3(.82, .8, .76); return m; }
vec3 tongueAt(vec3 c) { if (fBrow2.w < .5) return c; vec2 q = vec2(vB.x - uM.x - uM.z * .22, vB.y - uM.y - .001); float w = .0115, l = .0165; if (q.y > .0015) return c; float d = length(vec2(q.x / w, min(0., q.y + l - w) / w)); float e = 1. - smoothstep(.93, 1.02, d); vec3 k = vec3(.72, .16, .17) * (1. - .28 * smoothstep(.0016, .0, abs(q.x)) * smoothstep(-l, -.004, q.y)) * (.75 + .25 * smoothstep(0., -.006, q.y)); k *= 1. - .35 * smoothstep(.78, .98, d); return mix(c, k, e); }
vec3 irisAt(vec3 c, vec4 i, vec4 e) { vec2 q = vB.xy - i.xy; float d = length(q) / i.z; if (d > 1.12) return c; float u = (vB.x - e.x) / e.z, open = smoothstep(1.06, .9, (vB.y - e.y) / (e.w * sqrt(max(.02, 1. - u * u)))); float keep = smoothstep(.2, .42, luma(c));
  float ray = .85 + .3 * noise3(vec3(atan(q.y, q.x) * 9., d * 2., 1.)); vec3 k = mix(vec3(luma(fIris)), fIris, .78) * (.68 + 1.1 * smoothstep(.5, -.9, q.y / i.z)) * ray; k = mix(k, fIris * .22, smoothstep(.78, 1., d)); k = mix(k, vec3(.004), 1. - smoothstep(.44, .54, d)); return mix(c, k, (1. - smoothstep(.94, 1.08, d)) * open * (1. - keep)); }
float browShift(vec4 b, float v) { return fBrow2.x + fBrow2.y * pow(1. - v, 1.5) - fBrow2.y * .5 * v + (b.z > b.x ? fBrow2.z : 0.); }
float browY(vec4 b, float u, float arch) { return mix(b.y, b.w, u) + arch * 4. * u * (1. - u); }
vec3 browAt(vec3 c, vec4 b, vec3 tn) { float u = (vB.x - b.x) / (b.z - b.x); if (u < -.25 || u > 1.25) return c;
  float old = abs(vB.y - browY(b, u, fBrow0.y)) - fBrow0.x * 1.15, side = max(-u - .03, u - 1.06); c = mix(c, fSkin * tn, (1. - smoothstep(0., .0035, old)) * (1. - smoothstep(0., .06, side)));
  float v = clamp(u, 0., 1.), yc = mix(browY(b, v, fBrow0.y), mix(b.y, b.w, .35) + .002, fBrow.z * .85) + fBrow.y * (.35 + 2.6 * v * (1. - v)) + browShift(b, v), h = fBrow0.x * fBrow.x * smoothstep(-.1, .22, v + .08) * mix(1., .22, smoothstep(.35, 1., v));
  float hair = noise3(vec3((vB.x + (vB.y - yc) * (b.z > b.x ? -.9 : .9)) * 1500., vB.y * 260., 3.)), ed = (abs(vB.y - yc) - h) / .0016 + (hair - .5) * (.7 + 2.6 * fBrow.w), en = max(-u, u - 1.) / .05 + (hair - .5);
  return mix(c, fBrowC * (.7 + .5 * hair), .94 * (1. - smoothstep(-.5, .6, ed)) * (1. - smoothstep(-.3, .6, en))); }
vec3 lashAt(vec3 c, vec4 e, float side, vec3 tn) { float u = (vB.x - e.x) / e.z * side, y = (vB.y - e.y) / e.w, s = sqrt(max(0., 1. - u * u)); if (abs(u) > 1.7 || y < -.2 || y > 2.) return c;
  if (fPaint.y < .5) { float over = smoothstep(.98, 1.1, y / max(s, .25)) * (1. - smoothstep(1.5, 1.8, y / max(s, .3))); return mix(c, uLid * tn, over * smoothstep(.16, .04, luma(c)) * .9); } if (fPaint.y < 1.5) return c;
  float k = 1. - smoothstep(.1, .2, abs(y - s * 1.06) * (1. - .3 * u)); k *= step(abs(u), 1.); for (int i = 0; i < 3; i++) { float f = float(i), x0 = .62 + f * .17, y0 = sqrt(max(0., 1. - x0 * x0)) * 1.05; vec2 q = vec2(u - x0, (y - y0) * .62), d = normalize(vec2(.55 + f * .2, .62 - f * .1)); float al = dot(q, d), len = .42; if (al > -.03 && al < len) k = max(k, 1. - smoothstep(.02, .07 * (1. - al / len) + .025, abs(q.x * d.y - q.y * d.x))); } return mix(c, vec3(.012, .008, .007), k); }
/** 1 where no eyes and brows are: dark colour there is hair */
float outsideFace() { float top = max(fBL.y, fBR.y) + fBrow0.y; return max(smoothstep(.002, .008, max(vB.x - uER.x - uER.z, uEL.x - uEL.z - vB.x)), smoothstep(.006, .012, vB.y - top)) * step(uM.y + .01, vB.y); }
vec3 paintFace(vec3 c, vec3 tn) { float kind = fPaint.z, a = abs(vB.x - fHead.x), line = mouthLine(vB.x), t = (vB.x - uM.x) / uM.z; vec3 skin = fSkin * tn;
  if (fPaint.w > .5 && kind != 1.) { float topY = mix(fHead.z - .0125, fHead.z + .004, smoothstep(.03, .058, a)), on = smoothstep(topY + .002, topY - .002, vB.y) * smoothstep(fHead.y - .03, fHead.y - .015, vB.y), lips = (1. - smoothstep(1., 1.12, abs(t))) * smoothstep(-.0075, -.0055, vB.y - line) * (1. - smoothstep(.0018, .0035, vB.y - line)); c = mix(c, skin * (1. - .05 * smoothstep(.03, .07, a)), on * (1. - lips)); }
  if (vB.z > uFace.w) {
    vec2 k1 = (vB.xy - vec2(uEL.x - .006, uEL.y - .032)) / vec2(.021, .015), k2 = (vB.xy - vec2(uER.x + .006, uER.y - .032)) / vec2(.021, .015); float ch = exp(-dot(k1, k1)) + exp(-dot(k2, k2)); if (fPaint.x < 0.) c = mix(c, skin, ch * .85 * -fPaint.x); else c = mix(c, c * vec3(1.06, .62, .6), min(1., ch * fPaint.x * .75));
    c = browAt(c, fBL, tn); c = browAt(c, fBR, tn); c = irisAt(c, fIL, uEL); c = irisAt(c, fIR, uER); c = lashAt(c, uEL, -1., tn); c = lashAt(c, uER, 1., tn);
    float s = 1. - t * t; if (fLip.w > 0. && s > 0.) { float d = vB.y - line, up = fLip.x * pow(s, .6) * (1. - .18 * exp(-t * t * 90.)), dn = fLip.y * pow(s, .55), on = (1. - smoothstep(up - .0008, up + .0006, d)) * smoothstep(-dn - .0006, -dn + .001, d); float l = clamp(luma(c) / max(.02, luma(uLip * tn)), .35, 1.5); c = mix(c, fLipC * l, on * fLip.w); }
  }
  if (kind > .5 && !(fPaint.w > .5 && kind < 1.5)) { float b = beardAt(vB, kind), g = noise3(vB * 2300.); c = mix(c, fBeardC * .8, smoothstep(-.6, .8, b) * (kind < 1.5 ? .22 + .5 * smoothstep(.5, .8, g) : .72)); }
  if (vB.z > uFace.w) { c = eyeLid(c, uEL, tn, 0.); c = eyeLid(c, uER, tn, fMood.z); c = mouthOpen(c, tn); c = tongueAt(c); } return c; }
`.replace("uniform vec3 uLid,", "uniform vec3 fLipC, uLid,").replace("fLip.rgb * 0. + fLipC", "fLipC");

/** The places on a head after it was put on another neck. */
export function spotsOf(head: Who, by: { y: number } = { y: 0 }): Spots {
  const S = SPOTS[head], up = (a: N4): N4 => [a[0], a[1] + by.y, a[2], a[3]], both = (a: N4): N4 => [a[0], a[1] + by.y, a[2], a[3] + by.y];
  return { ...S, l: up(S.l), r: up(S.r), il: up(S.il), ir: up(S.ir), m: up(S.m), bl: both(S.bl), br: both(S.br), head: [S.head[0], S.head[1] + by.y, S.head[2] + by.y, S.head[3]] };
}
const v4 = (a: readonly number[]) => ({ value: new THREE.Vector4(a[0], a[1], a[2] ?? 0, a[3] ?? 0) }), col = (h: string) => ({ value: new THREE.Color(h) });
/** How much higher the lips get on this head: some models already have thick lips. */
export const lipHeight = (head: Who, want: number) => (want <= 1 ? want : Math.min(want, .027 / (SPOTS[head].lips[0] + SPOTS[head].lips[1])));
export type FaceUniforms = ReturnType<typeof faceUniforms>;
/** Uniforms of one person's face; `front` = depth where the face starts. */
export function faceUniforms(head: Who, f: FaceSettings, front: number, moved: THREE.Vector3) {
  const S = spotsOf(head, moved), dark = (h: string, k: number) => { const c = new THREE.Color(h); return { value: c.multiplyScalar(k) }; };
  return {
    uEL: v4(S.l), uER: v4(S.r), uM: v4(S.m), uFace: v4([f.lids, 0, 0, front]), fHead: v4(S.head), fShape: v4(f.shape), fEye: v4(f.eye), fNose: v4(f.nose), fMouth: v4([f.mouth[0], lipHeight(head, f.mouth[1]), f.mouth[2], f.mouth[3]]), fMood: v4([0, 0, f.wink, 0]),
    fIL: v4(S.il), fIR: v4(S.ir), fBL: v4(S.bl), fBR: v4(S.br), fBrow: v4(f.brow), fBrow0: v4(S.brow), fLip: v4([...S.lips, 0, f.lipAmount]), fLipC: col(f.lip), uLid: col(S.lid), uLip: col(S.lip), fSkin: col(S.skin),
    fIris: col(f.iris), fBrowC: dark(f.browColor, 0.62), fBeardC: dark(f.beardColor, 1.1), fPaint: v4([f.blush, f.lashes, f.beard, S.stubble ? 1 : 0]), fSkull: v4([...f.skull, 0]), fEyeY: { value: (S.l[1] + S.r[1]) / 2 }, fBrow2: v4([...f.brows, f.tongue])
  };
}
/** Layers of a beard: how many, so that it looks like hair and not like a mask. */
export const BEARD_LAYERS = 9;
