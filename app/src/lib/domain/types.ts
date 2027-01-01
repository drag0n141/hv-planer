/** Plan and catalog format of the HV-Planer (schema 2). Plain data, no UI. */

export const SCHEMA = 2;
/** Width of one modular unit (TE) in mm. */
export const TE = 18;

export type Phase = "L1" | "L2" | "L3";
export type Conductor = Phase | "N" | "PE";
export const PHASES: readonly Phase[] = ["L1", "L2", "L3"];
export const CONDUCTORS: readonly Conductor[] = ["L1", "L2", "L3", "N", "PE"];

/**
 * Kind of a terminal:
 *  L        any line conductor
 *  L1/L2/L3 pole of a multi-pole device (terminal name; the applied phase may differ)
 *  N, PE    neutral and protective earth
 *  ctrl     control input, not evaluated electrically
 */
export type PortKind = "L" | Phase | "N" | "PE" | "ctrl";
export const PORT_KINDS: readonly PortKind[] = ["L", "L1", "L2", "L3", "N", "PE", "ctrl"];

export interface InputPort {
  id: string;
  label: string;
  kind: PortKind;
  /** Optional grouping in the UI, e.g. "Versorgung" or "Netz 2". */
  bank?: string;
}

export interface OutputPort {
  id: string;
  label: string;
  kind: PortKind;
  /** Input whose potential this output passes on. null = own potential according to kind. */
  from: string | null;
  /** Maximum number of connected targets, null = unlimited. */
  max: number | null;
}

export type DeviceRole =
  | "rcd"
  | "protection"
  | "switch"
  | "distribution"
  | "terminal"
  | "meter"
  | "control"
  | "spd"
  | "other";
export const ROLES: readonly DeviceRole[] = [
  "rcd",
  "protection",
  "switch",
  "distribution",
  "terminal",
  "meter",
  "control",
  "spd",
  "other",
];

/** Symbol in the circuit diagram. */
export const SYMBOLS = ["breaker", "fuse", "rcd", "rcbo", "switch", "changeover", "contactor", "relay", "terminal", "spd", "meter", "supply", "distribution", "box"] as const;
export type SymbolKind = (typeof SYMBOLS)[number];

export interface DeviceDef {
  id: string;
  label: string;
  tech: string;
  category: string;
  role: DeviceRole;
  /** Circuit diagram symbol; derived from the role if not set. */
  symbol?: SymbolKind;
  /** Line conductors may be connected to poles L1/L2/L3 in any order (e.g. RCD 4P). */
  permutable?: boolean;
  /** Placeholder in the plan, not listed in the bill of materials (e.g. Reserve). */
  placeholder?: boolean;
  width: { unit: "te" | "mm"; value: number };
  /** Width may be changed per device in the plan. */
  resizable?: boolean;
  /** Takes its line conductors from the row's busbar as long as nothing is wired. */
  busbarFed?: boolean;
  /** Feeds the busbar to its right (e.g. RCD, main switch). */
  busbarFeed?: boolean;
  inputs: InputPort[];
  outputs: OutputPort[];
}

/** Catalog entry as delivered by the server. */
export interface CatalogEntry extends DeviceDef {
  builtin: boolean;
  hidden: boolean;
}

/** Reference to an output of a device or an external source. */
export interface Link {
  from: string;
  port: string;
}

export interface Device {
  id: string;
  /** Key in Plan.defs. */
  def: string;
  label: string;
  tech: string;
  field: number;
  row: number;
  /** Left edge on the DIN rail in mm. */
  x: number;
  /** Breite in mm. */
  width: number;
  /**
   * Phase setting. "auto" derives it from wiring and busbar; L1/L2/L3/N fix the
   * phase; "3P" and "none" are documentation only.
   */
  phase: DevicePhase;
  /** RCD group (free name). */
  group: string;
  status: "existing" | "new";
  /** Wiring: input ID → source. */
  inputs: Record<string, Link>;
  note?: string;
  /** What the device supplies, e.g. light or a socket. */
  icon?: DeviceIcon;
}

/** Icon from the library, kept with its drawing (24 × 24 grid) like the definitions in Plan.defs. */
export interface DeviceIcon {
  name: string;
  path: string;
}

export type DevicePhase = Phase | "N" | "3P" | "none" | "auto";
export const DEVICE_PHASES: readonly DevicePhase[] = ["auto", "L1", "L2", "L3", "N", "3P", "none"];

export interface ExternalSource {
  id: string;
  label: string;
}

export interface RailConfig {
  busbar: "none" | "1P" | "3P";
  start: Phase;
}

export interface Plan {
  schema: typeof SCHEMA;
  name: string;
  board: { fields: number; rows: number; te: number };
  /** Busbars per row, key "field:row" (zero-based). */
  rails: Record<string, RailConfig>;
  sources: ExternalSource[];
  devices: Device[];
  /** Snapshot of the catalog definitions in use. */
  defs: Record<string, DeviceDef>;
  insertStatus: "existing" | "new";
  /** Running counter for new IDs. */
  seq: number;
}

export const LIMITS = { fields: [1, 8], rows: [1, 12], te: [6, 48] } as const;

/** Keeps a cabinet size within the limits; anything that is not a number becomes the minimum. */
export function clampBoard(b: Plan["board"]): Plan["board"] {
  const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, Math.round(v) || lo));
  return { fields: clamp(b.fields, LIMITS.fields), rows: clamp(b.rows, LIMITS.rows), te: clamp(b.te, LIMITS.te) };
}

export const railKey = (field: number, row: number) => `${field}:${row}`;

export function emptyPlan(name = ""): Plan {
  return {
    schema: SCHEMA,
    name,
    board: { fields: 2, rows: 5, te: 12 },
    rails: {},
    sources: [],
    devices: [],
    defs: {},
    insertStatus: "existing",
    seq: 1,
  };
}

export function railConfig(plan: Plan, field: number, row: number): RailConfig {
  return plan.rails[railKey(field, row)] ?? { busbar: "none", start: "L1" };
}

export const SOURCE_PORTS: readonly Conductor[] = CONDUCTORS;
export const isSourceId = (id: string) => id.startsWith("s");

export function defOf(plan: Plan, device: Device): DeviceDef {
  return plan.defs[device.def] ?? MISSING_DEF;
}

export const MISSING_DEF: DeviceDef = {
  id: "missing",
  label: "Unbekanntes Gerät",
  tech: "",
  category: "Sonstiges",
  role: "other",
  width: { unit: "te", value: 1 },
  resizable: true,
  inputs: [],
  outputs: [],
};

export const defWidthMM = (def: DeviceDef) => (def.width.unit === "mm" ? def.width.value : def.width.value * TE);
