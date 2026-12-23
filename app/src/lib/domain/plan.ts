/**
 * Editing operations on a plan. All functions are pure:
 * they never change the plan passed in and return a new one.
 */
import {
  LIMITS,
  PHASES,
  TE,
  defOf,
  defWidthMM,
  railConfig,
  railKey,
  type Device,
  type DeviceDef,
  type Link,
  type Phase,
  type Plan,
  type RailConfig,
} from "./types";
import { Wiring, isLineKind } from "./wiring";

const EPS = 0.05;
const round1 = (n: number) => Math.round(n * 10) / 10;
const clone = <T>(v: T): T => structuredClone(v);

export const railWidth = (plan: Plan) => plan.board.te * TE;
export const usesTE = (def: DeviceDef) => def.width.unit === "te";

export function devicesOnRail(plan: Plan, field: number, row: number, ignoreId?: string): Device[] {
  return plan.devices.filter((d) => d.field === field && d.row === row && d.id !== ignoreId).sort((a, b) => a.x - b.x);
}

export function isFree(plan: Plan, field: number, row: number, x: number, width: number, ignoreId?: string): boolean {
  if (x < -EPS || x + width > railWidth(plan) + EPS) return false;
  return devicesOnRail(plan, field, row, ignoreId).every((d) => x + width <= d.x + EPS || x >= d.x + d.width - EPS);
}

/** Snaps a raw position: TE devices to whole TE, mm devices to 0.1 mm with snapping to neighbouring edges. */
export function snapX(plan: Plan, def: DeviceDef, width: number, field: number, row: number, raw: number, ignoreId?: string): number {
  const max = Math.max(0, railWidth(plan) - width);
  if (usesTE(def)) return Math.min(max, Math.max(0, Math.round(raw / TE) * TE));
  const x = round1(raw);
  let best = x;
  let bestDist = 2; // Fangbereich in mm
  const edges = [0, max, ...devicesOnRail(plan, field, row, ignoreId).flatMap((d) => [d.x + d.width, d.x - width])];
  for (const edge of edges) {
    {
      const dist = Math.abs(edge - x);
      if (dist <= bestDist) {
        best = edge;
        bestDist = dist;
      }
    }
  }
  return round1(Math.min(max, Math.max(0, best)));
}

/**
 * Makes room at position x by moving occupied devices to the right.
 * Returns the new positions of the moved devices, or null if the row is too short.
 */
export function makeRoom(plan: Plan, field: number, row: number, x: number, width: number, ignoreId?: string): Map<string, number> | null {
  const shifts = new Map<string, number>();
  if (x < -EPS || x + width > railWidth(plan) + EPS) return null;
  let cursor = x + width;
  for (const d of devicesOnRail(plan, field, row, ignoreId)) {
    if (d.x + d.width <= x + EPS) continue;
    if (d.x < cursor - EPS) {
      const nx = usesTE(defOf(plan, d)) ? Math.ceil(cursor / TE - 0.001) * TE : round1(cursor);
      shifts.set(d.id, nx);
      cursor = nx + d.width;
    } else cursor = d.x + d.width;
  }
  return cursor > railWidth(plan) + EPS ? null : shifts;
}

export interface Fit {
  x: number;
  shifts: Map<string, number>;
}

/** Snapped target position plus the required shifts; null if it does not fit. */
export function fitAt(plan: Plan, def: DeviceDef, width: number, field: number, row: number, raw: number, ignoreId?: string): Fit | null {
  const x = snapX(plan, def, width, field, row, raw, ignoreId);
  const shifts = makeRoom(plan, field, row, x, width, ignoreId);
  return shifts ? { x, shifts } : null;
}

function applyShifts(plan: Plan, shifts: Map<string, number>) {
  for (const d of plan.devices) {
    const nx = shifts.get(d.id);
    if (nx != null) d.x = nx;
  }
}

function nextId(plan: Plan, prefix: "d" | "s"): string {
  return `${prefix}${plan.seq++}`;
}

export interface PlaceResult {
  plan: Plan;
  id: string;
}

/** Places a new device; occupied neighbours move to the right. Returns null if the row is too short. */
export function placeDevice(src: Plan, def: DeviceDef, field: number, row: number, wantedX: number): PlaceResult | null {
  const width = defWidthMM(def);
  const fit = fitAt(src, def, width, field, row, wantedX);
  if (!fit) return null;
  const plan = clone(src);
  applyShifts(plan, fit.shifts);
  plan.defs[def.id] ??= clone(stripCatalogFields(def));
  const id = nextId(plan, "d");
  plan.devices.push({
    id,
    def: def.id,
    label: "",
    tech: def.tech,
    field,
    row,
    x: fit.x,
    width,
    phase: "auto",
    group: "",
    status: plan.insertStatus,
    inputs: {},
  });
  // A multi-pole device that feeds a busbar brings one along in a row without a busbar.
  if (def.busbarFeed && railConfig(plan, field, row).busbar === "none") {
    const poles = def.outputs.filter((p) => isLineKind(p.kind)).length;
    plan.rails[railKey(field, row)] = { busbar: poles >= 3 ? "3P" : "1P", start: "L1" };
  }
  return { plan, id };
}

export function stripCatalogFields(def: DeviceDef): DeviceDef {
  const { builtin: _b, hidden: _h, ...rest } = def as DeviceDef & { builtin?: boolean; hidden?: boolean };
  return rest;
}

export function moveDevice(src: Plan, id: string, field: number, row: number, wantedX: number): Plan | null {
  const cur = src.devices.find((d) => d.id === id);
  if (!cur) return null;
  const fit = fitAt(src, defOf(src, cur), cur.width, field, row, wantedX, id);
  if (!fit) return null;
  if (cur.field === field && cur.row === row && Math.abs(cur.x - fit.x) < EPS) return src;
  const plan = clone(src);
  applyShifts(plan, fit.shifts);
  Object.assign(plan.devices.find((d) => d.id === id)!, { field, row, x: fit.x });
  return plan;
}

export function updateDevice(src: Plan, id: string, patch: Partial<Omit<Device, "id" | "def" | "inputs">>): Plan {
  const plan = clone(src);
  const d = plan.devices.find((x) => x.id === id);
  if (d) Object.assign(d, patch);
  return plan;
}

export const WIDTH_LIMITS = { te: [0.5, 12], mm: [1, 300] } as const;

/**
 * Changes a device's width (TE in half steps, mm to 0.1). Neighbours move to the right
 * if needed. Returns null if the width does not fit up to the end of the row.
 */
export function resizeDevice(src: Plan, id: string, width: number): Plan | null {
  const cur = src.devices.find((d) => d.id === id);
  if (!cur || !Number.isFinite(width)) return null;
  const te = usesTE(defOf(src, cur));
  const w = te
    ? Math.min(WIDTH_LIMITS.te[1], Math.max(WIDTH_LIMITS.te[0], Math.round((width / TE) * 2) / 2)) * TE
    : round1(Math.min(WIDTH_LIMITS.mm[1], Math.max(WIDTH_LIMITS.mm[0], width)));
  if (Math.abs(w - cur.width) < EPS) return src;
  const shifts = makeRoom(src, cur.field, cur.row, cur.x, w, id);
  if (!shifts) return null;
  const plan = clone(src);
  applyShifts(plan, shifts);
  plan.devices.find((d) => d.id === id)!.width = w;
  return plan;
}

export function removeDevice(src: Plan, id: string): Plan {
  const plan = clone(src);
  plan.devices = plan.devices.filter((d) => d.id !== id);
  dropLinksTo(plan, id);
  pruneDefs(plan);
  return plan;
}

function dropLinksTo(plan: Plan, id: string) {
  for (const d of plan.devices) {
    for (const [k, l] of Object.entries(d.inputs)) if (l.from === id) delete d.inputs[k];
  }
}

function pruneDefs(plan: Plan) {
  const used = new Set(plan.devices.map((d) => d.def));
  for (const k of Object.keys(plan.defs)) if (!used.has(k)) delete plan.defs[k];
}

/** Copy to the right of the original, otherwise at the first free spot of the row. Without wiring. */
export function duplicateDevice(src: Plan, id: string): PlaceResult | null {
  const cur = src.devices.find((d) => d.id === id);
  if (!cur) return null;
  const te = usesTE(defOf(src, cur));
  const step = te ? TE : 0.1;
  let x = te ? Math.ceil((cur.x + cur.width) / TE - 0.001) * TE : round1(cur.x + cur.width);
  if (!isFree(src, cur.field, cur.row, x, cur.width)) {
    x = 0;
    while (x + cur.width <= railWidth(src) + EPS && !isFree(src, cur.field, cur.row, x, cur.width)) x = round1(x + step);
    if (x + cur.width > railWidth(src) + EPS) return null;
  }
  const plan = clone(src);
  const copy: Device = { ...clone(cur), id: nextId(plan, "d"), x, inputs: {}, label: cur.label ? `${cur.label} Kopie` : "" };
  plan.devices.push(copy);
  return { plan, id: copy.id };
}

// ---------- Wiring ----------

export function connect(src: Plan, deviceId: string, inputId: string, link: Link | null): Plan {
  const plan = clone(src);
  const d = plan.devices.find((x) => x.id === deviceId);
  if (!d) return src;
  if (link) d.inputs[inputId] = { from: link.from, port: link.port };
  else delete d.inputs[inputId];
  return plan;
}

/**
 * Connects all matching inputs of a device to a source: same-named terminals first,
 * then the same conductor kind. Taken outputs and wrong phases are skipped.
 */
export function autoConnect(src: Plan, deviceId: string, fromId: string): Plan {
  const w = new Wiring(src);
  const d = w.devices.get(deviceId);
  if (!d || deviceId === fromId) return src;
  const outs = w.outputsOf(fromId);
  const taken = new Set<string>();
  const usable = (inputId: string) => (p: (typeof outs)[number]) =>
    !taken.has(p.id) &&
    (p.max == null || w.consumers(fromId, p.id).filter((c) => !c.implicit && c.device.id !== deviceId).length < p.max) &&
    w.accepts(d, inputId, fromId, p.id);
  const plan = clone(src);
  const target = plan.devices.find((x) => x.id === deviceId)!;
  for (const inp of w.def(d).inputs) {
    if (inp.kind === "ctrl") continue;
    const ok = usable(inp.id);
    const match = outs.find((p) => p.id === inp.id && ok(p)) ?? outs.find((p) => p.kind === inp.kind && ok(p)) ?? outs.find(ok);
    if (!match) continue;
    target.inputs[inp.id] = { from: fromId, port: match.id };
    if (match.max != null) taken.add(match.id);
  }
  return plan;
}

/**
 * Connects a complete outlet set (e.g. L1.2/L2.2/L3.2/N.2 of a tap-off terminal) to a
 * target device. Existing connections from this source to the target are removed first.
 * Returns null if no conductor matches.
 */
export function connectGroup(src: Plan, fromId: string, portIds: string[], targetId: string): Plan | null {
  const cleared = clone(src);
  const t0 = cleared.devices.find((x) => x.id === targetId);
  if (!t0 || fromId === targetId) return null;
  for (const [k, l] of Object.entries(t0.inputs)) if (l.from === fromId) delete t0.inputs[k];
  const w = new Wiring(cleared);
  const target = w.devices.get(targetId)!;
  const outs = w.outputsOf(fromId).filter((p) => portIds.includes(p.id));
  const plan = clone(cleared);
  const t = plan.devices.find((x) => x.id === targetId)!;
  let count = 0;
  for (const out of outs) {
    const inp = w.def(target).inputs.find((p) => p.kind !== "ctrl" && p.kind === out.kind && !t.inputs[p.id] && w.accepts(target, p.id, fromId, out.id));
    if (!inp) continue;
    t.inputs[inp.id] = { from: fromId, port: out.id };
    count++;
  }
  return count ? plan : null;
}

/**
 * Re-attaches single-pole devices of a row to the matching pole of their feeding device
 * after the busbar changed (e.g. start phase L3: first MCB on RCD-L3).
 */
function remapRail(plan: Plan, field: number, row: number) {
  const w = new Wiring(plan);
  for (const d of w.onRail(field, row)) {
    const def = w.def(d);
    for (const inp of def.inputs) {
      const link = d.inputs[inp.id];
      const slot = w.busbarSlot(d, inp.id);
      if (!link || slot == null) continue;
      const feeder = w.devices.get(link.from);
      if (!feeder || feeder.field !== field || feeder.row !== row || !w.def(feeder).busbarFeed) continue;
      const need = w.busbarPhaseAt(field, row, slot, d.group);
      const port = w.def(feeder).outputs.find((p) => isLineKind(p.kind) && w.outputPotential(feeder.id, p.id) === need);
      if (port) plan.devices.find((x) => x.id === d.id)!.inputs[inp.id] = { from: feeder.id, port: port.id };
    }
  }
}

// ---------- Cabinet, rows, sources ----------

export function outOfBounds(plan: Plan, board: Plan["board"]): Device[] {
  const max = board.te * TE;
  return plan.devices.filter((d) => d.field >= board.fields || d.row >= board.rows || d.x + d.width > max + EPS);
}

/** Changes the cabinet size. Devices outside are removed. */
export function setBoard(src: Plan, wanted: Plan["board"]): Plan {
  const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, Math.round(v) || lo));
  const board = { fields: clamp(wanted.fields, LIMITS.fields), rows: clamp(wanted.rows, LIMITS.rows), te: clamp(wanted.te, LIMITS.te) };
  const plan = clone(src);
  const gone = new Set(outOfBounds(plan, board).map((d) => d.id));
  plan.board = board;
  plan.devices = plan.devices.filter((d) => !gone.has(d.id));
  gone.forEach((id) => dropLinksTo(plan, id));
  for (const k of Object.keys(plan.rails)) {
    const [f, r] = k.split(":").map(Number);
    if (f >= board.fields || r >= board.rows) delete plan.rails[k];
  }
  pruneDefs(plan);
  return plan;
}

export function setRail(src: Plan, field: number, row: number, patch: Partial<RailConfig>): Plan {
  const plan = clone(src);
  plan.rails[railKey(field, row)] = { ...railConfig(plan, field, row), ...patch };
  remapRail(plan, field, row);
  return plan;
}

/** Swaps two rows of a field including devices and busbar. */
export function swapRows(src: Plan, field: number, a: number, b: number): Plan {
  if (a === b || Math.min(a, b) < 0 || Math.max(a, b) >= src.board.rows) return src;
  const plan = clone(src);
  for (const d of plan.devices) {
    if (d.field !== field) continue;
    if (d.row === a) d.row = b;
    else if (d.row === b) d.row = a;
  }
  const ka = railKey(field, a);
  const kb = railKey(field, b);
  const ra = plan.rails[ka];
  const rb = plan.rails[kb];
  delete plan.rails[ka];
  delete plan.rails[kb];
  if (ra) plan.rails[kb] = ra;
  if (rb) plan.rails[ka] = rb;
  return plan;
}

/** Rotates the busbar start phases (L1, L3, L2) so the phases are loaded more evenly. */
export function balancePhases(src: Plan): Plan {
  const pattern: Phase[] = ["L1", "L3", "L2"];
  const plan = clone(src);
  let i = 0;
  for (let f = 0; f < plan.board.fields; f++) {
    for (let r = 0; r < plan.board.rows; r++) {
      const cfg = railConfig(plan, f, r);
      if (cfg.busbar === "none") continue;
      plan.rails[railKey(f, r)] = { ...cfg, start: pattern[i++ % pattern.length] };
      remapRail(plan, f, r);
    }
  }
  return plan;
}

export function addSource(src: Plan, label: string): PlaceResult {
  const plan = clone(src);
  const id = nextId(plan, "s");
  plan.sources.push({ id, label: label.trim() || "Externe Quelle" });
  return { plan, id };
}

export function renameSource(src: Plan, id: string, label: string): Plan {
  const plan = clone(src);
  const s = plan.sources.find((x) => x.id === id);
  if (s) s.label = label;
  return plan;
}

export function removeSource(src: Plan, id: string): Plan {
  const plan = clone(src);
  plan.sources = plan.sources.filter((s) => s.id !== id);
  dropLinksTo(plan, id);
  return plan;
}

/** Empties the plan (devices, sources, busbars); name and cabinet size stay. */
export function clearPlan(src: Plan): Plan {
  return { ...clone(src), devices: [], sources: [], rails: {}, defs: {} };
}

/**
 * Replaces the definition stored in the plan with the current catalog entry.
 * Connections to terminals that no longer exist are removed.
 */
export function refreshDef(src: Plan, def: DeviceDef): Plan {
  if (!src.defs[def.id]) return src;
  const plan = clone(src);
  plan.defs[def.id] = clone(stripCatalogFields(def));
  const inputs = new Set(def.inputs.map((p) => p.id));
  const outputs = new Set(def.outputs.map((p) => p.id));
  for (const d of plan.devices) {
    if (d.def === def.id) {
      for (const k of Object.keys(d.inputs)) if (!inputs.has(k)) delete d.inputs[k];
    }
    for (const [k, l] of Object.entries(d.inputs)) {
      const from = plan.devices.find((x) => x.id === l.from);
      if (from?.def === def.id && !outputs.has(l.port)) delete d.inputs[k];
    }
  }
  return plan;
}

// ---------- Figures ----------

export interface Summary {
  devices: number;
  usedMM: number;
  freeMM: number;
  usedPercent: number;
  /** Devices per line conductor; three-phase devices count on all three. */
  phases: Record<Phase, number>;
  newDevices: number;
  /** Devices with and without an assigned feed. */
  linked: number;
  unlinked: number;
}

export function summarize(plan: Plan, w = new Wiring(plan)): Summary {
  const total = plan.board.fields * plan.board.rows * railWidth(plan);
  const used = plan.devices.reduce((s, d) => s + d.width, 0);
  const phases: Record<Phase, number> = { L1: 0, L2: 0, L3: 0 };
  let linked = 0;
  for (const d of plan.devices) {
    for (const p of w.phasesOf(d)) if (PHASES.includes(p as Phase)) phases[p as Phase]++;
    if (w.def(d).inputs.some((p) => w.link(d, p.id))) linked++;
  }
  return {
    devices: plan.devices.length,
    usedMM: round1(used),
    freeMM: round1(total - used),
    usedPercent: total ? Math.round((used / total) * 100) : 0,
    phases,
    newDevices: plan.devices.filter((d) => d.status === "new").length,
    linked,
    unlinked: plan.devices.length - linked,
  };
}

/** Position of a device as text, e.g. "F1 R2 · TE 3,5" (first TE = 1) or "F1 R2 · 10,4 mm". */
export function positionText(d: Device, def: DeviceDef): string {
  const pos = usesTE(def) ? `TE ${(d.x / TE + 1).toLocaleString("de-DE", { maximumFractionDigits: 1 })}` : `${d.x.toLocaleString("de-DE", { maximumFractionDigits: 1 })} mm`;
  return `F${d.field + 1} R${d.row + 1} · ${pos}`;
}

/** Number with the matching noun: "1 Gerät", "3 Geräte". */
export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function widthText(width: number, def: DeviceDef): string {
  if (usesTE(def)) return `${(width / TE).toLocaleString("de-DE", { maximumFractionDigits: 2 })} TE`;
  return `${width.toLocaleString("de-DE", { maximumFractionDigits: 1 })} mm`;
}

const de1 = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Occupied range as text, e.g. "F1 R1 · TE 1–4" or "F1 R2 · 0,0–5,2 mm". */
export function positionRange(d: Device, def: DeviceDef): string {
  const head = `F${d.field + 1} R${d.row + 1} · `;
  if (!usesTE(def)) return `${head}${de1(d.x)}–${de1(d.x + d.width)} mm`;
  const first = Math.round(d.x / TE) + 1;
  const last = Math.round((d.x + d.width) / TE);
  return `${head}TE ${first}${d.width > TE + EPS && last > first ? `–${last}` : ""}`;
}

/** Usage of a row, e.g. "8 / 12 TE" or "57,2 / 216 mm". */
export function railUsage(plan: Plan, field: number, row: number): string {
  const list = devicesOnRail(plan, field, row);
  const used = list.reduce((s, d) => s + d.width, 0);
  if (list.some((d) => !usesTE(defOf(plan, d)))) return `${de1(used)} / ${railWidth(plan)} mm`;
  return `${(used / TE).toLocaleString("de-DE", { maximumFractionDigits: 1 })} / ${plan.board.te} TE`;
}
