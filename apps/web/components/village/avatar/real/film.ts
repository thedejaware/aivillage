/**
 * The film-style head (Face 7): a detailed head with its own fine surface pictures, real-looking eyes that move,
 * and soft light in the skin. It is cut into skin and hair like the other models, so that hair, skin colour,
 * the Face tab and all movements work on it.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { FACE_PIXEL, FACE_VERTEX, SPOTS, type FaceUniforms } from "./face";
import type { FilmHead } from "./look";
import { clean, PARTS, type Src } from "./segment";

/** the file, metres per unit in it, and the height of the chin (units from the middle) */
const FILE: Record<FilmHead, { file: string; size: number; chin: number }> = {
  film: { file: "film1", size: 0.474, chin: -0.0812 },
  filmman: { file: "film2", size: 0.4143, chin: -0.1797 }
};
export interface FilmSrc extends Src { normalMap: THREE.Texture; roughnessMap: THREE.Texture; neckZ: number }

/** Loads a head and puts it on the neck of `w`, its body. */
export async function loadFilm(who: FilmHead, w: Src, ORDER: string[]): Promise<FilmSrc> {
  const { file, size, chin: low0 } = FILE[who], g = await new GLTFLoader().loadAsync(`/characters/${file}.glb`); let mesh!: THREE.Mesh;
  g.scene.updateMatrixWorld(true); g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; });
  const mat = mesh.material as THREE.MeshStandardMaterial, geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld), box = new THREE.Box3().setFromBufferAttribute(geo.attributes.position as THREE.BufferAttribute), c = box.getCenter(new THREE.Vector3());
  geo.translate(-c.x, -c.y - low0, -c.z).scale(size, size, size).translate(0, SPOTS[who].head[1], 0);
  const P = geo.attributes.position, N = P.count, chin = SPOTS[who].head[1]; let lo = 9, hi = -9;
  for (let i = 0; i < N; i++) if (Math.abs(P.getX(i)) < 0.02 && Math.abs(P.getY(i) - chin + 0.03) < 0.01) { lo = Math.min(lo, P.getZ(i)); hi = Math.max(hi, P.getZ(i)); }
  geo.translate(0, 0, w.at.neck.z - (lo + hi) / 2);
  const pos = new Float32Array(P.array), idx = geo.index!.array, nT = idx.length / 3, tri = new Uint8Array(nT), rgb = new Float32Array(nT * 3), UV = geo.attributes.uv;
  const tex = mat.map!, im = tex.image as ImageBitmap, cv = document.createElement("canvas"); cv.width = im.width; cv.height = im.height; const x = cv.getContext("2d")!; x.drawImage(im, 0, 0); const img = x.getImageData(0, 0, cv.width, cv.height);
  for (let t = 0; t < nT; t++) {
    const s = [0, 0, 0];
    for (const B of [[0.34, 0.33, 0.33], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]]) { let u = 0, v = 0; for (let j = 0; j < 3; j++) { u += B[j] * UV.getX(idx[t * 3 + j]); v += B[j] * UV.getY(idx[t * 3 + j]); } const o = (Math.min(cv.height - 1, Math.max(0, Math.floor(v * cv.height))) * cv.width + Math.min(cv.width - 1, Math.max(0, Math.floor(u * cv.width)))) * 4; for (let j = 0; j < 3; j++) s[j] += img.data[o + j] / 4; }
    rgb.set(s, t * 3); tri[t] = PARTS.indexOf(s[0] < 110 ? "hair" : "skin");
  }
  // the head moves as one piece, the neck bends softly down to the shoulders
  const J = new Uint16Array(N * 4), W = new Float32Array(N * 4), id = (n: string) => ORDER.indexOf(n), ss = THREE.MathUtils.smoothstep;
  for (let i = 0; i < N; i++) { const y = P.getY(i), head = ss(y, chin - 0.055, chin - 0.004), low = (1 - head) * (1 - ss(y, chin - 0.1, chin - 0.045)); J.set([id("Head"), id("neck"), id("Spine"), 0], i * 4); W.set([head, 1 - head - low, low, 0], i * 4); }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(J, 4)); geo.setAttribute("skinWeight", new THREE.BufferAttribute(W, 4));
  const at: Src["at"] = {}; for (const n of ORDER) at[n] = w.at[n].clone();
  const s: FilmSrc = { who, geo, mesh: mesh as never, names: ORDER, bindWorld: [], inv: [], tex, img, tri, idx, at, pos, rgb, normalMap: mat.normalMap!, roughnessMap: mat.roughnessMap!, neckZ: w.at.neck.z };
  clean(s); return s;
}

const room = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
/** Soft light from all sides, like in a photo studio. Made once. */
export function roomLight(gl: THREE.WebGLRenderer): THREE.Texture {
  let t = room.get(gl); if (!t) { const p = new THREE.PMREMGenerator(gl); t = p.fromScene(new RoomEnvironment(), 0.04).texture; p.dispose(); room.set(gl, t); } return t;
}

/** On this head the line of the mouth is straight; the smile comes from bending it. */
const straight = (glsl: string) => glsl.replaceAll("uM.w * .74", "0.").replaceAll("uM.w * mw * ((fMouth.z + fMood.x)", ".0125 * mw * (max(fMouth.z + .62 + fMood.x, -.42)");
const EYES = `uniform vec2 uGaze; uniform vec4 uNeck; uniform vec3 uTone, uHair; uniform float uBrowOwn, uBald, uNeckFlat;
float eyeIn(vec4 e) { float u = (vB.x - e.x) / e.z, s = sqrt(max(0., 1. - u * u)); return vB.z < uFace.w ? 0. : smoothstep(.0, .12, s - abs((vB.y - e.y - .0004) / e.w) * 1.06 - .02) * step(abs(u), 1.); }
vec3 eyeBall(vec3 c, vec4 e, vec4 i) { float on = eyeIn(e); if (on <= 0.) return c; vec2 p = vB.xy - i.xy - uGaze; float d = length(p) / i.z, u = (vB.x - e.x) / e.z, v = (vB.y - e.y) / e.w;
  vec3 w = vec3(.80, .78, .77) * (1. - .22 * u * u) * (1. - .5 * smoothstep(.25, 1., v)); float ray = .8 + .4 * noise3(vec3(atan(p.y, p.x) * 7., d * 2.5, 2.));
  vec3 k = fIris * (.55 + 1.5 * smoothstep(.6, -.9, p.y / i.z)) * ray; k = mix(k, fIris * .12, smoothstep(.72, 1., d)); k = mix(k, vec3(.002), 1. - smoothstep(.40, .47, d)); k *= 1. - .45 * smoothstep(.2, 1., v);
  k += vec3(.9) * (1. - smoothstep(.10, .17, length(p / i.z - vec2(-.30, .36)))); return mix(c, mix(w, k, 1. - smoothstep(.95, 1.04, d)), on); }
/** the brows of the picture, only in the colour of the hair */
float browIn(vec4 b) { float u = (vB.x - b.x) / (b.z - b.x); return (1. - smoothstep(fBrow0.x * 1.5, fBrow0.x * 2.2, abs(vB.y - browY(b, clamp(u, 0., 1.), fBrow0.y)))) * smoothstep(-.12, -.04, u) * (1. - smoothstep(1.06, 1.14, u)); }
vec3 filmFace(vec3 c) { float line = mouthLine(vB.x), t = (vB.x - uM.x) / uM.z;
  if (abs(vB.x) < .006 && abs(vB.y - uM.y - .0018) < .004 && luma(c) < .16) c = uLip * uTone * .8; // a dark spot of the scan
  vec2 k1 = (vB.xy - vec2(uEL.x - .004, uEL.y - .03)) / vec2(.021, .015), k2 = (vB.xy - vec2(uER.x + .004, uER.y - .03)) / vec2(.021, .015); float ch = exp(-dot(k1, k1)) + exp(-dot(k2, k2)); if (fPaint.x < 0.) c = mix(c, fSkin * uTone, ch * .7 * -fPaint.x); else c = mix(c, c * vec3(1.05, .68, .66), min(1., ch * fPaint.x * .7));
  if (uBrowOwn > .5) { float in1 = max(browIn(fBL), browIn(fBR)), dk = in1 * (1. - smoothstep(.06, .24, luma(c) / max(.25, luma(uTone)))); c = mix(c, fBrowC * .9, dk * .8); } else { c = browAt(c, fBL, uTone); c = browAt(c, fBR, uTone); }
  c = eyeBall(c, uEL, fIL); c = eyeBall(c, uER, fIR); c = lashAt(c, uEL, -1., uTone); c = lashAt(c, uER, 1., uTone);
  float s = 1. - t * t; if (fLip.w > 0. && s > 0.) { float d = vB.y - line, up = fLip.x * pow(s, .75) * (1. - .16 * exp(-t * t * 90.)), dn = fLip.y * pow(s, .6), on = (1. - smoothstep(up - .0012, up + .0004, d)) * smoothstep(-dn - .0004, -dn + .0014, d), l = clamp(luma(c) / max(.02, luma(uLip * uTone)), .35, 1.5); c = mix(c, fLipC * mix(vec3(1.), min(uTone, vec3(1.)), .6) * l, on * fLip.w * .9); }
  if (fPaint.z > .5) { float b = beardAt(vB, fPaint.z), g = noise3(vB * 2300.); c = mix(c, fBeardC * .8, smoothstep(-.6, .8, b) * (fPaint.z < 1.5 ? .18 + .45 * smoothstep(.5, .8, g) : .72)); }
  c = eyeLid(c, uEL, uTone, 0.); c = eyeLid(c, uER, uTone, fMood.z); c = mouthOpen(c, uTone); return tongueAt(c); }
`;
/** Light goes a little into skin: the edge of the shadow is soft and warm. */
const SOFT_LIGHT = THREE.ShaderChunk.lights_physical_pars_fragment.replace("float dotNL = saturate( dot( geometryNormal, directLight.direction ) );", "float rawNL = dot( geometryNormal, directLight.direction ); float dotNL = saturate( rawNL ); vec3 softNL = saturate( ( vec3( rawNL ) + vec3( .28, .1, .06 ) ) / vec3( 1.28, 1.1, 1.06 ) );").replace("vec3 irradiance = dotNL * directLight.color;", "vec3 irradiance = softNL * directLight.color;");

export interface FilmLook { skin: THREE.Color; hair: THREE.Color; /** skin colour of the hairline when there is no hair */ bald: boolean; /** keep the painted brows */ ownBrows: boolean; /** neck hole: lower end, radius, middle */ neck: { y: number; r: number; z: number; chin: number; /** wider at the sides than in front: front / side */ flat: number } }
export type FilmUniforms = ReturnType<typeof filmUniforms>;
export const filmUniforms = (l: FilmLook) => ({
  uGaze: { value: new THREE.Vector2() }, uNeck: { value: new THREE.Vector4(l.neck.y, l.neck.r, l.neck.z, l.neck.chin) }, uNeckFlat: { value: l.neck.flat }, uSkinT: { value: l.skin }, uTone: { value: new THREE.Color(1, 1, 1) }, uHair: { value: l.hair }, uBrowOwn: { value: l.ownBrows ? 1 : 0 }, uBald: { value: l.bald ? 1 : 0 }
});

/** The skin (and its own hair) of the film head. */
export function filmMaterial(s: FilmSrc, face: FaceUniforms, own: FilmUniforms): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({ map: s.tex, normalMap: s.normalMap, roughnessMap: s.roughnessMap, roughness: 1, metalness: 0, side: THREE.DoubleSide });
  s.tex.anisotropy = 8; own.uTone.value.copy(own.uSkinT.value).multiply(new THREE.Color(1 / face.fSkin.value.r, 1 / face.fSkin.value.g, 1 / face.fSkin.value.b));
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, face, own);
    sh.vertexShader = "attribute float aEdge; varying float vEdge; varying vec3 vB; uniform vec4 fBrow2, fBL, fBR;\n" + straight(FACE_VERTEX) + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
 vB = position; vEdge = aEdge; transformed = bendFace(position);
 { float fr = smoothstep(uFace.w, uFace.w + .02, position.z), ax = abs(position.x - fHead.x), up = clamp(fMouth.z + .62 + fMood.x, 0., 1.3); vec2 ch = vec2((ax - .039) / .018, (position.y - uM.y - .024) / .0155); float cheek = exp(-dot(ch, ch)) * fr * up; transformed.z += .004 * cheek; transformed.y += .0027 * cheek;
   float my = (position.y - uM.y) / .016, wide = exp(-my * my) * (1. - smoothstep(1.3, 2.5, ax / uM.z)); transformed.x += fr * up * wide * (position.x - fHead.x) * .17;
   vec4 b = position.x > fHead.x ? fBR : fBL; float u = clamp((position.x - b.x) / (b.z - b.x), 0., 1.); transformed.y += fr * exp(-pow((position.y - mix(b.y, b.w, u)) / .011, 2.)) * (fBrow2.x + fBrow2.y * (1. - 1.5 * u) + (position.x > fHead.x ? fBrow2.z : 0.)); }`);
    sh.fragmentShader = "varying float vEdge; varying vec3 vB;\n" + straight(FACE_PIXEL) + EYES + sh.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
 if (vB.y < uNeck.w - .03 && (length(vec2(vB.x * uNeckFlat, vB.z - uNeck.z)) > uNeck.y || vB.y < uNeck.x)) discard;
 float hairOn; { vec3 c = diffuseColor.rgb; float l = luma(c); hairOn = (1. - smoothstep(.07, .2, l)) * (vB.z > uFace.w ? max(outsideFace(), step(fEdgeTop(), vB.y)) : smoothstep(uNeck.w - .03, uNeck.w - .015, vB.y)); vec3 skin = c * uTone; skin = mix(skin, uTone * fSkin * (.45 + .55 * clamp(l / luma(fSkin), .2, 1.5)), .12) * vec3(1.03, .99, .965);
   vec3 hair = uBald > .5 ? uTone * fSkin : uHair * clamp(.35 + .65 * l / .010, .35, 2.6); diffuseColor.rgb = mix(skin, hair, max(hairOn, uBald * smoothstep(.3, .8, vEdge) * .9)); if (vB.z > uFace.w) diffuseColor.rgb = filmFace(diffuseColor.rgb); }`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n float eyeOn = max(eyeIn(uEL), eyeIn(uER)) * (1. - step(.5, max(uFace.x, uFace.y))); roughnessFactor = mix(max(roughnessFactor, mix(.5, .62, hairOn)), .07, eyeOn);")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n { vec3 flatN = normalize(vNormal) * (gl_FrontFacing ? 1. : -1.); normal = normalize(mix(normal, flatN, max(eyeOn, uBald * hairOn))); if (dot(normal, flatN) < .35) normal = flatN; }")
      .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n reflectedLight.directSpecular = mix(min(reflectedLight.directSpecular, vec3(.16)), reflectedLight.directSpecular, eyeOn); reflectedLight.indirectSpecular = mix(min(reflectedLight.indirectSpecular, vec3(.12)), reflectedLight.indirectSpecular * .5, eyeOn);")
      .replace("#include <lights_physical_pars_fragment>", SOFT_LIGHT);
    sh.fragmentShader = sh.fragmentShader.replace("float outsideFace()", "float fEdgeTop() { return max(fBL.y, fBR.y) + fBrow0.y + .012; }\nfloat outsideFace()");
  };
  m.customProgramCacheKey = () => "film"; return m;
}

/** The fine hair of a film head on another head. */
export function filmHair(s: FilmSrc, color: THREE.Color): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: s.tex, normalMap: s.normalMap, roughness: 0.62, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uHair = { value: color };
    sh.fragmentShader = "uniform vec3 uHair;\n" + sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n float l = dot(diffuseColor.rgb, vec3(.3, .59, .11)); if (l > .16) discard; diffuseColor.rgb = uHair * clamp(.35 + .65 * l / .010, .35, 2.6);")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n { vec3 flatN = normalize(vNormal) * (gl_FrontFacing ? 1. : -1.); if (dot(normal, flatN) < .35) normal = flatN; }");
  };
  m.customProgramCacheKey = () => "filmhair"; return m;
}
