/**
 * Plan access for the MCP server: compact descriptions and validated edits.
 *
 * Fields, rows and TE positions count from 1 here, as in the interface.
 * Unlike the editor, which only offers valid choices, every edit is checked and
 * rejected with a message that says what to do instead.
 */
import library from "virtual:icon-library";
import { findIcon, searchIcons, toDeviceIcon } from "./icons";
import * as ops from "./plan";
import { circuits, checkPlan, deviceList, type Issue } from "./reports";
import { LIMITS, TE, defOf, defWidthMM, isSourceId, railConfig, type Device, type DeviceDef, type DevicePhase, type Phase, type Plan, type RailConfig } from "./types";
import { Wiring } from "./wiring";

/** Position on a rail: TE slot counted from 1, or distance from the left edge in mm. */
export interface Place {
  field: number;
  row: number;
  te?: number;
  mm?: number;
}

interface DeviceFields {
  label?: string;
  tech?: string;
  phase?: DevicePhase;
  group?: string;
  status?: Device["status"];
  note?: string;
  /** Name in the icon library; null removes the icon. */
  icon?: string | null;
}

/** Devices and sources are named by ID or by the ref given to them earlier in the same list. */
export type Edit =
  | ({ op: "add_device"; catalog_id: string; ref?: string } & Place & DeviceFields)
  | ({ op: "update_device"; device: string; width_te?: number; width_mm?: number } & DeviceFields)
  | ({ op: "move_device"; device: string } & Place)
  | { op: "remove_device"; device: string }
  | { op: "connect"; device: string; input: string; from: string; output: string }
  | { op: "disconnect"; device: string; input: string }
  | { op: "auto_connect"; device: string; from: string }
  | { op: "add_source"; label: string; ref?: string }
  | { op: "rename_source"; source: string; label: string }
  | { op: "remove_source"; source: string }
  | { op: "set_rail"; field: number; row: number; busbar?: RailConfig["busbar"]; start_phase?: Phase }
  | { op: "set_board"; fields?: number; rows?: number; te_per_row?: number }
  | { op: "rename_plan"; name: string };

export class EditError extends Error {}

const fail = (text: string): never => {
  throw new EditError(text);
};

const round = (n: number) => Math.round(n * 10) / 10;
const usesTE = (def: DeviceDef) => def.width.unit === "te";

// ---------- Edits ----------

function checkRail(plan: Plan, field: number, row: number) {
  const { fields, rows } = plan.board;
  if (field > fields || row > rows) fail(`field ${field}, row ${row} does not exist; the board has ${fields} fields with ${rows} rows each`);
}

/** Left edge in mm. Without te or mm: the first gap that is wide enough. */
function placeX(plan: Plan, def: DeviceDef, width: number, at: Place, ignoreId?: string): number {
  checkRail(plan, at.field, at.row);
  const [field, row] = [at.field - 1, at.row - 1];
  if (at.te != null && at.mm != null) fail("give either te or mm, not both");
  if (at.mm != null || at.te != null) {
    const x = at.mm ?? (at.te! - 1) * TE;
    if (x + width > ops.railWidth(plan) + 0.05) fail(`the device is ${ops.widthText(width, def)} wide and would end beyond the row (${plan.board.te} TE)`);
    return x;
  }
  const ends = ops.devicesOnRail(plan, field, row, ignoreId).map((d) => d.x + d.width);
  for (const end of [0, ...ends]) {
    const x = usesTE(def) ? Math.ceil(end / TE - 0.001) * TE : round(end);
    if (ops.isFree(plan, field, row, x, width, ignoreId)) return x;
  }
  return fail(`no gap of ${ops.widthText(width, def)} in field ${at.field}, row ${at.row}`);
}

const NO_ROOM = "the row is too short: devices to the right would be pushed beyond its end";

function iconOf(wanted: string) {
  const name = wanted.replace(/^mdi[:-]/, "");
  const icon = findIcon(library, name);
  if (icon) return toDeviceIcon(icon);
  const similar = searchIcons(library, name).slice(0, 12).map((i) => i[0]);
  return fail(`icon "${name}" does not exist${similar.length ? `; similar: ${similar.join(", ")}` : ""}`);
}

function fieldsOf(edit: DeviceFields): Partial<Device> {
  const patch: Partial<Device> = {};
  if (edit.label !== undefined) patch.label = edit.label;
  if (edit.tech !== undefined) patch.tech = edit.tech;
  if (edit.phase !== undefined) patch.phase = edit.phase;
  if (edit.group !== undefined) patch.group = edit.group;
  if (edit.status !== undefined) patch.status = edit.status;
  if (edit.note !== undefined) patch.note = edit.note;
  if (edit.icon !== undefined) patch.icon = edit.icon === null ? undefined : iconOf(edit.icon);
  return patch;
}

const portList = (ports: { id: string }[]) => ports.map((p) => p.id).join(", ") || "none";

function connect(plan: Plan, d: Device, input: string, from: string, output: string): Plan {
  const def = defOf(plan, d);
  if (!def.inputs.some((p) => p.id === input)) fail(`${d.id} has no input "${input}"; inputs: ${portList(def.inputs)}`);
  if (from === d.id) fail("a device cannot feed itself");
  const w = new Wiring(plan);
  const outs = w.outputsOf(from);
  const out = outs.find((p) => p.id === output) ?? fail(`${from} has no output "${output}"; outputs: ${portList(outs)}`);
  const next = ops.connect(plan, d.id, input, { from, port: output });
  const before = w.consumers(from, output).filter((c) => !c.implicit && !(c.device.id === d.id && c.input === input));
  if (out.max != null && before.length >= out.max) fail(`output "${output}" of ${from} is already taken by ${before.map((c) => c.device.id).join(", ")} (at most ${out.max})`);
  // The phase is judged as if the input were free, like in the editor's selection.
  const free = new Wiring(ops.connect(plan, d.id, input, null));
  if (!free.accepts(free.devices.get(d.id)!, input, from, output)) {
    fail(`output "${output}" of ${from} carries ${free.outputPotential(from, output) ?? out.kind}, but input "${input}" of ${d.id} needs ${free.requiredConductor(free.devices.get(d.id)!, input) ?? "another conductor"}`);
  }
  return next;
}

function applyEdit(plan: Plan, edit: Edit, catalog: Map<string, DeviceDef>, refs: Map<string, string>): Plan {
  const name = (ref: string | undefined, id: string) => {
    if (!ref) return;
    if (refs.has(ref) || /^[ds]\d+$/.test(ref)) fail(`ref "${ref}" is already in use or looks like an ID`);
    refs.set(ref, id);
  };
  const device = (v: string) => {
    const id = refs.get(v) ?? v;
    return plan.devices.find((d) => d.id === id) ?? fail(`device "${v}" does not exist`);
  };
  const source = (v: string) => {
    const id = refs.get(v) ?? v;
    return plan.sources.find((s) => s.id === id) ?? fail(`source "${v}" does not exist`);
  };
  const node = (v: string) => (isSourceId(refs.get(v) ?? v) ? source(v).id : device(v).id);

  switch (edit.op) {
    case "add_device": {
      // Definitions already in the plan take precedence, as in the editor.
      const def = plan.defs[edit.catalog_id] ?? catalog.get(edit.catalog_id) ?? fail(`catalog entry "${edit.catalog_id}" does not exist`);
      const r = ops.placeDevice(plan, def, edit.field - 1, edit.row - 1, placeX(plan, def, defWidthMM(def), edit)) ?? fail(NO_ROOM);
      name(edit.ref, r.id);
      return ops.updateDevice(r.plan, r.id, fieldsOf(edit));
    }
    case "update_device": {
      const d = device(edit.device);
      let next = ops.updateDevice(plan, d.id, fieldsOf(edit));
      if (edit.width_te != null || edit.width_mm != null) {
        const te = usesTE(defOf(plan, d));
        const width = te ? edit.width_te : edit.width_mm;
        if (width == null) fail(`${d.id} is measured in ${te ? "TE, use width_te" : "mm, use width_mm"}`);
        next = ops.resizeDevice(next, d.id, te ? width! * TE : width!) ?? fail(NO_ROOM);
      }
      return next;
    }
    case "move_device": {
      const d = device(edit.device);
      return ops.moveDevice(plan, d.id, edit.field - 1, edit.row - 1, placeX(plan, defOf(plan, d), d.width, edit, d.id)) ?? fail(NO_ROOM);
    }
    case "remove_device":
      return ops.removeDevice(plan, device(edit.device).id);
    case "connect":
      return connect(plan, device(edit.device), edit.input, node(edit.from), edit.output);
    case "disconnect": {
      const d = device(edit.device);
      if (!d.inputs[edit.input]) fail(`input "${edit.input}" of ${d.id} is not wired; a feed derived from the busbar cannot be disconnected`);
      return ops.connect(plan, d.id, edit.input, null);
    }
    case "auto_connect": {
      const d = device(edit.device);
      const from = node(edit.from);
      const next = ops.autoConnect(plan, d.id, from);
      const wired = Object.values(next.devices.find((x) => x.id === d.id)!.inputs).some((l) => l.from === from);
      return wired ? next : fail(`no free output of ${from} fits an input of ${d.id}`);
    }
    case "add_source": {
      const r = ops.addSource(plan, edit.label);
      name(edit.ref, r.id);
      return r.plan;
    }
    case "rename_source":
      return ops.renameSource(plan, source(edit.source).id, edit.label);
    case "remove_source":
      return ops.removeSource(plan, source(edit.source).id);
    case "set_rail": {
      checkRail(plan, edit.field, edit.row);
      const patch: Partial<RailConfig> = {};
      if (edit.busbar) patch.busbar = edit.busbar;
      if (edit.start_phase) patch.start = edit.start_phase;
      return ops.setRail(plan, edit.field - 1, edit.row - 1, patch);
    }
    case "set_board": {
      const board = { fields: edit.fields ?? plan.board.fields, rows: edit.rows ?? plan.board.rows, te: edit.te_per_row ?? plan.board.te };
      const gone = ops.outOfBounds(plan, board);
      if (gone.length) fail(`these devices would no longer fit; move or remove them first: ${gone.map((d) => d.id).join(", ")}`);
      return ops.setBoard(plan, board);
    }
    case "rename_plan":
      return { ...plan, name: edit.name };
  }
}

export interface EditResult {
  plan: Plan;
  /** ref → ID of the created devices and sources. */
  created: Record<string, string>;
  /** IDs of all devices and sources that did not exist before. */
  added: string[];
  /** Other devices that were pushed along their row to make room. */
  shifted: string[];
  /** Errors and warnings of the plausibility check that were not there before. */
  newIssues: Issue[];
}

/** Applies all edits or, if one is invalid, none: throws an EditError naming the edit. */
export function applyEdits(src: Plan, edits: Edit[], catalog: DeviceDef[]): EditResult {
  const defs = new Map(catalog.map((d) => [d.id, d]));
  const refs = new Map<string, string>();
  let plan = src;
  edits.forEach((edit, i) => {
    try {
      plan = applyEdit(plan, edit, defs, refs);
    } catch (e) {
      throw e instanceof EditError ? new EditError(`Edit ${i + 1} (${edit.op}): ${e.message}. Nothing was saved.`) : e;
    }
  });
  const moved = new Set(edits.flatMap((e) => (e.op === "move_device" ? [refs.get(e.device) ?? e.device] : [])));
  const old = new Map(src.devices.map((d) => [d.id, d]));
  const sources = new Set(src.sources.map((s) => s.id));
  const key = (i: Issue) => `${i.deviceId}|${i.text.slice(i.text.indexOf(": "))}`;
  const known = new Set(checkPlan(src).map(key));
  return {
    plan,
    created: Object.fromEntries(refs),
    added: [...plan.sources.filter((s) => !sources.has(s.id)), ...plan.devices.filter((d) => !old.has(d.id))].map((x) => x.id),
    shifted: plan.devices.filter((d) => !moved.has(d.id) && old.has(d.id) && Math.abs(old.get(d.id)!.x - d.x) > 0.05).map((d) => d.id),
    newIssues: checkPlan(plan).filter((i) => i.level !== "info" && !known.has(key(i))),
  };
}

// ---------- Descriptions ----------

/** Leaves out empty values, so long lists stay short. */
const compact = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v != null)) as Partial<T>;

export function describePlan(plan: Plan) {
  const w = new Wiring(plan);
  const s = ops.summarize(plan, w);
  const rails: object[] = [];
  for (let f = 0; f < plan.board.fields; f++) {
    for (let r = 0; r < plan.board.rows; r++) {
      const cfg = railConfig(plan, f, r);
      if (cfg.busbar === "none" && !w.onRail(f, r).length) continue;
      rails.push({ field: f + 1, row: r + 1, busbar: cfg.busbar, ...(cfg.busbar === "none" ? {} : { start_phase: cfg.start }), used: ops.railUsage(plan, f, r) });
    }
  }
  return {
    board: { fields: plan.board.fields, rows: plan.board.rows, te_per_row: plan.board.te },
    summary: { devices: s.devices, new_devices: s.newDevices, used_percent: s.usedPercent, devices_per_phase: s.phases, devices_without_feed: s.unlinked },
    sources: plan.sources,
    /** Rows without devices and busbar are left out. */
    rails,
    devices: deviceList(plan, w).map(({ id, position, label, device, tech, phase, group, status, from, to }) =>
      compact({ id, position, label, type: device, tech, phase, rcd_group: group, status, fed_by: from, feeds: to, note: w.devices.get(id)?.note, icon: w.devices.get(id)?.icon?.name }),
    ),
  };
}

export function describeDevice(plan: Plan, id: string) {
  const w = new Wiring(plan);
  const d = w.devices.get(id);
  if (!d) return null;
  const def = w.def(d);
  return {
    ...compact({ id, label: d.label, type: def.label, catalog_id: d.def, role: def.role, category: def.category, tech: d.tech, note: d.note, icon: d.icon?.name }),
    position: ops.positionRange(d, def),
    width: ops.widthText(d.width, def),
    status: d.status,
    phase: w.phaseText(d),
    phase_setting: d.phase,
    rcd_group: w.group(d),
    /** From the device up to the source that feeds it. */
    feed_path: w.chain(d).map((x) => ({ id: x, label: w.nodeLabel(x) })),
    inputs: def.inputs.map((p) => {
      const l = w.link(d, p.id);
      return compact({ id: p.id, kind: p.kind, from: l?.from, output: l?.port, from_label: l ? w.nodeLabel(l.from) : "", via: l ? (l.implicit ? "busbar" : "wire") : "", conductor: l ? w.inputPotential(d, p.id) : "" });
    }),
    outputs: def.outputs.map((p) => ({
      ...compact({ id: p.id, kind: p.kind, conductor: w.outputPotential(id, p.id), max: p.max }),
      feeds: w.consumers(id, p.id).map((c) => ({ id: c.device.id, label: w.nodeLabel(c.device.id), input: c.input })),
    })),
  };
}

export function describeCircuits(plan: Plan) {
  return circuits(plan).map((c) => ({
    device: c.deviceId,
    label: c.label,
    conductors: c.lines,
    ...compact({ rcd_group: c.group, neutral_from: c.neutral, earth_from: c.earth }),
    path: c.steps.map((s) => compact({ id: s.id, label: s.label, tech: s.source ? "" : s.sub, role: s.role })),
  }));
}

export function describeDef(def: DeviceDef) {
  return {
    catalog_id: def.id,
    label: def.label,
    ...compact({ tech: def.tech }),
    category: def.category,
    role: def.role,
    width: `${def.width.value} ${def.width.unit === "te" ? "TE" : "mm"}`,
    inputs: def.inputs.map((p) => p.id),
    outputs: def.outputs.map((p) => p.id),
    ...(def.busbarFed ? { takes_phase_from_busbar: true } : {}),
    ...(def.busbarFeed ? { feeds_busbar: true } : {}),
  };
}

/** Size limits of a board. */
export { LIMITS };
