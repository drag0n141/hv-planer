/**
 * Icons that show what a device supplies, taken from the Material Design Icons.
 * The library itself is large and loaded separately (virtual:icon-library); a plan
 * keeps the name and the drawing of the icons it uses, so it can be shown without it.
 */
import type { DeviceIcon } from "./types";

/** [name, aliases, tags, path] */
export type LibraryIcon = readonly [name: string, aliases: string, tags: string, path: string];
export type IconLibrary = readonly LibraryIcon[];

/** Usual loads, offered before anything is searched. */
export const COMMON_ICONS: Readonly<Record<string, string>> = {
  lightbulb: "Licht",
  "power-socket-de": "Steckdose",
  stove: "Herd",
  "toaster-oven": "Backofen",
  microwave: "Mikrowelle",
  dishwasher: "Spülmaschine",
  fridge: "Kühlschrank",
  "coffee-maker": "Kaffeemaschine",
  "washing-machine": "Waschmaschine",
  "tumble-dryer": "Trockner",
  "water-boiler": "Warmwasser",
  radiator: "Heizung",
  "heat-pump": "Wärmepumpe",
  "air-conditioner": "Klimaanlage",
  fan: "Lüftung",
  "window-shutter": "Rollladen",
  garage: "Garage",
  doorbell: "Klingel",
  "router-wireless": "Netzwerk",
  television: "Fernseher",
  "ev-station": "Wallbox",
  "solar-power": "Photovoltaik",
  "home-battery": "Stromspeicher",
  "water-pump": "Pumpe",
  "smoke-detector": "Rauchmelder",
  cctv: "Kamera",
  "outdoor-lamp": "Außenlicht",
  tree: "Garten",
  tools: "Werkstatt",
  shower: "Bad",
  bed: "Schlafzimmer",
  sofa: "Wohnzimmer",
  desk: "Büro",
};

/** German search terms → beginnings of icon names, best match first. */
export const GERMAN_TERMS: Readonly<Record<string, readonly string[]>> = {
  abzug: ["fan"],
  alarm: ["alarm-light", "alarm-bell", "shield-home"],
  antenne: ["antenna", "satellite"],
  aquarium: ["fishbowl", "fish"],
  arbeitszimmer: ["desk"],
  aufzug: ["elevator"],
  auto: ["car"],
  außen: ["outdoor-lamp", "coach-lamp", "tree"],
  backofen: ["toaster-oven", "stove"],
  bad: ["shower", "bathtub", "toilet"],
  badewanne: ["bathtub"],
  batterie: ["battery", "home-battery"],
  baum: ["tree", "pine-tree"],
  beleuchtung: ["lightbulb", "ceiling-light"],
  bewegungsmelder: ["motion-sensor"],
  bewässerung: ["sprinkler", "watering-can"],
  bildschirm: ["monitor"],
  blitz: ["lightning-bolt", "flash"],
  boiler: ["water-boiler"],
  brunnen: ["water-pump", "fountain"],
  büro: ["desk", "briefcase"],
  computer: ["desktop-tower", "laptop"],
  dachboden: ["home-roof"],
  decke: ["ceiling-light", "ceiling-fan"],
  drehstrom: ["lightning-bolt", "sine-wave"],
  drucker: ["printer"],
  durchlauferhitzer: ["water-boiler"],
  dusche: ["shower"],
  elektroauto: ["ev-station", "car-electric"],
  esszimmer: ["table-chair", "silverware"],
  fenster: ["window"],
  fernseher: ["television"],
  feuer: ["fire", "fireplace"],
  flur: ["door", "coat-rack"],
  fritteuse: ["pot-steam"],
  fußbodenheizung: ["heating-coil"],
  garage: ["garage"],
  garten: ["tree", "flower", "sprinkler"],
  gast: ["account", "bed"],
  gefrier: ["fridge", "snowflake"],
  glocke: ["bell"],
  haus: ["home"],
  hebeanlage: ["water-pump"],
  heizung: ["radiator", "heating-coil", "heat-pump"],
  herd: ["stove"],
  hobby: ["hammer", "tools"],
  holz: ["saw-blade", "circular-saw"],
  hund: ["dog"],
  jalousie: ["blinds", "window-shutter"],
  kaffee: ["coffee"],
  kamera: ["cctv", "camera"],
  kamin: ["fireplace"],
  katze: ["cat"],
  keller: ["home-floor-negative-1", "stairs-down"],
  kinder: ["teddy-bear", "baby"],
  klima: ["air-conditioner", "snowflake"],
  klingel: ["doorbell", "bell"],
  kochfeld: ["stove"],
  kochen: ["stove", "pot", "chef-hat"],
  kompressor: ["air-filter", "gauge"],
  küche: ["countertop", "stove", "fridge", "silverware"],
  kühlschrank: ["fridge"],
  lampe: ["lamp", "ceiling-light", "floor-lamp", "desk-lamp"],
  lautsprecher: ["speaker"],
  leuchte: ["lightbulb", "ceiling-light", "wall-sconce"],
  licht: ["lightbulb", "ceiling-light", "light-switch", "lamp"],
  lüfter: ["fan"],
  lüftung: ["fan", "hvac"],
  markise: ["storefront", "blinds"],
  maschine: ["washing-machine", "coffee-maker", "engine"],
  mikrowelle: ["microwave"],
  motor: ["engine"],
  musik: ["music", "speaker"],
  nähen: ["needle"],
  netzwerk: ["router", "lan", "server-network", "ethernet"],
  notlicht: ["exit-run", "alarm-light"],
  ofen: ["stove", "toaster-oven", "fireplace"],
  photovoltaik: ["solar"],
  pool: ["pool"],
  pumpe: ["water-pump", "pump", "heat-pump"],
  rasen: ["mower", "grass"],
  rauchmelder: ["smoke-detector"],
  reserve: ["dots-horizontal", "circle-outline"],
  rollladen: ["window-shutter", "blinds", "roller-shade"],
  rollo: ["roller-shade", "window-shutter"],
  sauna: ["hot-tub", "heat-wave"],
  schalter: ["light-switch", "toggle-switch"],
  schlafzimmer: ["bed"],
  schreibtisch: ["desk"],
  schweißen: ["lightning-bolt"],
  server: ["server"],
  solar: ["solar"],
  speicher: ["home-battery", "battery"],
  spiegel: ["mirror", "vanity-light"],
  spülmaschine: ["dishwasher"],
  geschirrspüler: ["dishwasher"],
  staubsauger: ["vacuum", "robot-vacuum"],
  steckdose: ["power-socket", "power-plug"],
  stecker: ["power-plug", "ev-plug"],
  steuerung: ["home-automation", "chip"],
  strom: ["lightning-bolt", "power-plug"],
  säge: ["circular-saw", "saw-blade", "hand-saw"],
  teich: ["waves", "fish"],
  telefon: ["phone", "deskphone"],
  terrasse: ["table-furniture", "outdoor-lamp", "patio-heater"],
  thermostat: ["thermostat"],
  toaster: ["toaster"],
  toilette: ["toilet"],
  tor: ["gate", "garage", "boom-gate"],
  treppe: ["stairs"],
  trockner: ["tumble-dryer", "hair-dryer"],
  tür: ["door", "doorbell"],
  tv: ["television"],
  uhr: ["clock"],
  ventilator: ["fan", "ceiling-fan"],
  wallbox: ["ev-station", "car-electric", "ev-plug"],
  warmwasser: ["water-boiler"],
  waschmaschine: ["washing-machine"],
  wasser: ["water"],
  wasserkocher: ["kettle"],
  wc: ["toilet"],
  wechselrichter: ["solar-power", "current-ac", "sine-wave"],
  werkstatt: ["tools", "hammer-wrench", "saw-blade"],
  whirlpool: ["hot-tub"],
  wlan: ["wifi", "router-wireless"],
  wohnzimmer: ["sofa"],
  wärmepumpe: ["heat-pump"],
  zähler: ["meter-electric", "counter"],
  zimmer: ["bed", "sofa", "door"],
};

const plain = (s: string) => s.toLocaleLowerCase("de").normalize("NFD").replace(/\p{M}/gu, "");
const TERMS = Object.entries(GERMAN_TERMS).map(([term, names]) => [plain(term), names] as const);
const COMMON = Object.entries(COMMON_ICONS).map(([name, label]) => [name, plain(label)] as const);

/** Word beginnings: "pump" is found in "water-pump", but "car" not in "scar". */
const startsWord = (text: string, part: string) => text.startsWith(part) || text.includes(`-${part}`) || text.includes(` ${part}`);

/** How well an icon fits one search word; 0 is best, null does not fit. */
function matcher(word: string): (icon: LibraryIcon) => number | null {
  const common = new Set(COMMON.filter(([, label]) => label.startsWith(word)).map(([name]) => name));
  // "Lich", "Licht" and compounds such as "Flurlicht" or "Steckdosen"
  const german = TERMS.filter(([term]) => term.startsWith(word) || (term.length >= 4 && word.includes(term)))
    .sort(([a], [b]) => a.length - b.length)
    .flatMap(([, names]) => names);
  return ([name, aliases, tags]) => {
    if (common.has(name) || name === word) return 0;
    const i = german.findIndex((g) => name === g || name.startsWith(`${g}-`));
    if (i >= 0) return 1 + Math.min(i, 9) / 10 + (name === german[i] ? 0 : 0.5);
    if (name.startsWith(word)) return 2;
    if (startsWord(name, word)) return 3;
    if (startsWord(aliases, word)) return 4;
    return startsWord(tags, word) ? 5 : null;
  };
}

/** Finds icons by German or English words, best matches first. Icons that match all words win. */
export function searchIcons(library: IconLibrary, query: string): LibraryIcon[] {
  const words = plain(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!words.length) return [];
  const matchers = words.map(matcher);
  return library
    .flatMap((icon) => {
      const hits = matchers.map((m) => m(icon)).filter((s) => s != null);
      return hits.length ? [{ icon, missing: words.length - hits.length, score: hits.reduce((a, b) => a + b, 0) }] : [];
    })
    .filter((x, _, all) => x.missing === 0 || !all.some((y) => y.missing === 0))
    .sort((a, b) => a.missing - b.missing || a.score - b.score || a.icon[0].length - b.icon[0].length || a.icon[0].localeCompare(b.icon[0]))
    .map((x) => x.icon);
}

export const findIcon = (library: IconLibrary, name: string) => library.find((i) => i[0] === name);

export const toDeviceIcon = ([name, , , path]: LibraryIcon): DeviceIcon => ({ name, path });

/** German name where there is one, otherwise the name in the library. */
export const iconLabel = (name: string) => (Object.hasOwn(COMMON_ICONS, name) ? COMMON_ICONS[name] : name.replaceAll("-", " "));

/** Checks an icon from a file or an older version; anything that is not a plain drawing is dropped. */
export function cleanIcon(v: unknown): DeviceIcon | undefined {
  const { name, path } = (v ?? {}) as Partial<DeviceIcon>;
  const ok = typeof name === "string" && /^[a-z0-9-]{1,60}$/.test(name) && typeof path === "string" && path.length <= 8000 && /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9eE ,.+-]*$/.test(path);
  return ok ? { name, path } : undefined;
}
