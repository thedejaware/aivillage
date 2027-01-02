/** Chooses the parts of the realistic villager for a saved appearance. Pure, tested. */
import { faceSettings, type FaceSettings } from "./face";
import { colorHex, HAIR_COLORS, OUTFIT_COLORS, SKIN_TONES, type Appearance } from "@aivillage/shared";

export type Body = "man" | "woman";
/** Complete people in one outfit, standing with their arms out: clothes, hair and head can all be used. */
export type Outfit = "dress" | "hoodie" | "overalls" | "suit";
/** The model a part comes from. */
export type Who = Body | Outfit | FilmHead;
/** The detailed heads, each with its own hair. */
export type FilmHead = "film" | "filmman";
/** The body an outfit model was measured on. */
export const MEASURED_ON: Record<Outfit, Body> = { dress: "woman", hoodie: "woman", overalls: "woman", suit: "man" };
/** The body a detailed head was put on when it was measured. */
export const FILM_BODY: Record<FilmHead, Body> = { film: "woman", filmman: "man" };
export const isFilm = (w: string): w is FilmHead => w in FILM_BODY;
export const isOutfit = (w: string): w is Outfit => w in MEASURED_ON;

/** What is done with a hair model: full = as it is. */
export type HairCut = "full" | "bob" | "ponytail" | "side" | "mohawk";

export interface RealLook {
  body: Body;
  /** the model the head comes from */
  head: FilmHead;
  /** filmman short, film bun, woman long, hoodie afro, suit curls, overalls pigtails */
  hair: Who | "none";
  cut: HairCut;
  /** no hair model, but the head has the hair colour */
  buzz: boolean;
  /** man = T-shirt and jeans, the others their own outfit */
  top: Who;
  /** shorts = the trousers cut above the knee, with bare legs */
  legs: "trousers" | "shorts";
  /** long sleeves of another model (the sweater is the dress with the sleeves of the hoodie) */
  sleeves: Outfit | null;
  /** another colour for the trousers, or null = as the model */
  trousers: string | null;
  /** white stripes on the sides */
  stripes: boolean;
  /** the dress below the waist, or null = one colour */
  skirtColor: string | null;
  skin: string;
  hairColor: string;
  topColor: string;
  /** how wide the body is (the build), 1 = average */
  width: number;
  /** the brows of the model fit: nothing else was chosen (only the film head uses this) */
  ownBrows: boolean;
  /** the choices of the Face tab */
  face: FaceSettings;
}

const HEAD: Record<string, FilmHead> = { w5: "film", m3: "filmman" };
const HAIR: Record<string, [Who | "none", HairCut]> = {
  bald: ["none", "full"], buzz: ["none", "full"], short: ["filmman", "full"], side_part: ["overalls", "side"], curly: ["suit", "full"], afro: ["hoodie", "full"], mohawk: ["hoodie", "mohawk"],
  bob: ["woman", "bob"], long: ["woman", "full"], ponytail: ["overalls", "ponytail"], bun: ["film", "full"], pigtails: ["overalls", "full"]
};
const TOP: Record<string, Who> = {
  tshirt_jeans: "man", shirt_shorts: "man", overalls: "overalls", suit: "suit", hoodie: "hoodie", tracksuit: "hoodie", sweater_skirt: "dress", dress: "dress"
};

const WIDTH: Record<string, number> = { slim: 0.94, average: 1, athletic: 1.04, curvy: 1.07, broad: 1.12 };

function bodyFor(a: Appearance): Body {
  if (a.gender === "male") return "man";
  if (a.gender === "female") return "woman";
  return a.facialHair !== "none" || a.build === "broad" ? "man" : "woman";
}

/** Only long, smooth hair fits under a hat: with the other styles the hat shows cropped hair instead. */
const HATS = new Set(["cap", "beanie"]), UNDER_HAT = new Set(["long", "bob", "pigtails"]);
const dark = (hex: string) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255 < 0.55; };

export function realLook(a: Appearance): RealLook {
  const [hair, cut] = HAIR[a.hair] ?? HAIR.short;
  const tucked = HATS.has(a.accessory) && hair !== "none" && !UNDER_HAT.has(a.hair);
  const head = a.gender === "male" ? "filmman" : a.gender === "female" ? "film" : HEAD[a.head] ?? "film", topColor = colorHex(OUTFIT_COLORS, a.outfitColor), sweater = a.outfit === "sweater_skirt";
  return {
    body: bodyFor(a), head,
    hair: tucked ? "none" : hair, cut: tucked ? "full" : cut,
    buzz: tucked || a.hair === "buzz" || a.hair === "mohawk",
    top: TOP[a.outfit] ?? "man",
    legs: a.outfit === "shirt_shorts" ? "shorts" : "trousers",
    sleeves: sweater ? "hoodie" : null,
    trousers: a.outfit === "tracksuit" ? topColor : null,
    stripes: a.outfit === "tracksuit",
    skirtColor: sweater ? (dark(topColor) ? "#cdb892" : "#343c50") : null,
    skin: colorHex(SKIN_TONES, a.skin),
    hairColor: colorHex(HAIR_COLORS, a.hairColor),
    topColor,
    width: WIDTH[a.build] ?? 1,
    ownBrows: a.brows === "natural",
    face: faceSettings(a)
  };
}

/** The model files a look needs (an outfit also needs the body it was measured on). */
export function modelsFor(l: RealLook): Who[] {
  const use = new Set<Who>([l.body, l.head, l.top]);
  if (l.hair !== "none") use.add(l.hair);
  if (l.sleeves) use.add(l.sleeves);
  if (l.legs === "shorts") use.add("dress");
  for (const w of [...use]) if (isOutfit(w)) use.add(MEASURED_ON[w]);
  for (const w of [...use]) if (isFilm(w)) use.add(FILM_BODY[w]);
  return [...use];
}
