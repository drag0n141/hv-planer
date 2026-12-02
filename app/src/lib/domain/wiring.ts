/**
 * Electrical evaluation of a plan: which source feeds which input,
 * which potential is present at which terminal.
 *
 * The logic knows no device types. It only uses the information from the
 * device definition (terminals, busbarFed, busbarFeed, permutable).
 */
import {
  PHASES,
  TE,
  defOf,
  isSourceId,
  railConfig,
  type Conductor,
  type Device,
  type DeviceDef,
  type ExternalSource,
  type InputPort,
  type Link,
  type OutputPort,
  type Phase,
  type Plan,
  type PortKind,
} from "./types";

const EPS = 0.05;

export interface EffectiveLink extends Link {
  /** true = not wired but derived from the row's busbar. */
  implicit: boolean;
}

export interface Consumer {
  device: Device;
  input: string;
  implicit: boolean;
}

export const isLineKind = (k: PortKind) => k === "L" || k === "L1" || k === "L2" || k === "L3";
export const isPoleKind = (k: PortKind) => k === "L1" || k === "L2" || k === "L3";
export const isPhase = (c: Conductor | null | undefined): c is Phase => c === "L1" || c === "L2" || c === "L3";

export class Wiring {
  readonly devices = new Map<string, Device>();
  readonly sources = new Map<string, ExternalSource>();
  private rails = new Map<string, Device[]>();
  private linkCache = new Map<string, EffectiveLink | null>();
  private consumerMap: Map<string, Consumer[]> | null = null;
  private groupCache = new Map<string, string>();
  private kids: Map<string, Device[]> | null = null;
  private order: Device[] | null = null;

  constructor(readonly plan: Plan) {
    for (const s of plan.sources) this.sources.set(s.id, s);
    for (const d of plan.devices) {
      this.devices.set(d.id, d);
      const key = `${d.field}:${d.row}`;
      let list = this.rails.get(key);
      if (!list) this.rails.set(key, (list = []));
      list.push(d);
    }
    for (const list of this.rails.values()) list.sort((a, b) => a.x - b.x);
  }

  def(d: Device): DeviceDef {
    return defOf(this.plan, d);
  }

  /** Devices of a row, from left to right. */
  onRail(field: number, row: number): Device[] {
    return this.rails.get(`${field}:${row}`) ?? [];
  }

  /** All devices in reading order: field, row, position. */
  ordered(): Device[] {
    return (this.order ??= [...this.plan.devices].sort((a, b) => a.field - b.field || a.row - b.row || a.x - b.x));
  }

  nodeLabel(id: string): string {
    const s = this.sources.get(id);
    if (s) return s.label;
    const d = this.devices.get(id);
    return d ? d.label || this.def(d).label : "?";
  }

  /** Outputs of a device or an external source. */
  outputsOf(id: string): OutputPort[] {
    if (isSourceId(id)) {
      if (!this.sources.has(id)) return [];
      return (["L1", "L2", "L3", "N", "PE"] as const).map((c) => ({ id: c, label: c, kind: c, from: null, max: null }));
    }
    const d = this.devices.get(id);
    return d ? this.def(d).outputs : [];
  }

  hasOutput(id: string, port: string): boolean {
    return this.outputsOf(id).some((p) => p.id === port);
  }

  // ---------- Busbar ----------

  /** Nearest device to the left in the row that feeds the busbar. */
  busbarFeeder(field: number, row: number, x: number, group = ""): Device | null {
    let best: Device | null = null;
    for (const d of this.onRail(field, row)) {
      if (d.x + d.width > x + EPS) break;
      if (!this.def(d).busbarFeed) continue;
      if (group && d.group && d.group !== group) continue;
      best = d;
    }
    return best;
  }

  /** Busbar phase at position x (mm), null without a busbar. */
  busbarPhaseAt(field: number, row: number, x: number, group = "", seen = new Set<string>()): Phase | null {
    const cfg = railConfig(this.plan, field, row);
    if (cfg.busbar === "none") return null;
    const base = rotate(cfg.start);
    const feeder = this.busbarFeeder(field, row, x, group);
    if (!feeder) {
      if (cfg.busbar === "1P") return cfg.start;
      return base[mod3(Math.floor(x / TE + EPS))];
    }
    const lineOuts = this.def(feeder).outputs.filter((p) => isLineKind(p.kind));
    const pot = (p: OutputPort) => this.outputPotential(feeder.id, p.id, seen);
    if (lineOuts.length < 3) {
      // Single-pole feeder (e.g. RCD 2P): the busbar carries its phase.
      const first = lineOuts.map(pot).find(isPhase);
      return first ?? cfg.start;
    }
    if (cfg.busbar === "1P") {
      // Single-phase busbar behind a multi-pole device: it hangs on the pole named by the
      // selected phase and carries whatever is actually present there.
      const port = lineOuts.find((p) => p.kind === cfg.start);
      const c = port ? pot(port) : null;
      return isPhase(c) ? c : cfg.start;
    }
    // The busbar takes over the phase order actually present at the feeding device.
    const actual = base.map((nominal) => {
      const port = lineOuts.find((p) => p.kind === nominal);
      const c = port ? pot(port) : null;
      return isPhase(c) ? c : nominal;
    });
    const origin = feeder.x + feeder.width;
    return actual[mod3(Math.floor((x - origin) / TE + EPS))];
  }

  // ---------- Connections ----------

  /** Wired source of an input, or the one derived from the busbar. */
  link(d: Device, inputId: string): EffectiveLink | null {
    const key = `${d.id}|${inputId}`;
    const hit = this.linkCache.get(key);
    if (hit !== undefined) return hit;
    const result = this.computeLink(d, inputId);
    this.linkCache.set(key, result);
    return result;
  }

  private computeLink(d: Device, inputId: string): EffectiveLink | null {
    const explicit = d.inputs[inputId];
    if (explicit) {
      return this.hasOutput(explicit.from, explicit.port) ? { ...explicit, implicit: false } : null;
    }
    const slot = this.busbarSlot(d, inputId);
    if (slot == null) return null;
    const phase = this.busbarPhaseAt(d.field, d.row, slot, d.group);
    const feeder = this.busbarFeeder(d.field, d.row, slot, d.group);
    if (!phase || !feeder) return null;
    const port = this.def(feeder)
      .outputs.filter((p) => isLineKind(p.kind))
      .find((p) => this.outputPotential(feeder.id, p.id) === phase);
    return port ? { from: feeder.id, port: port.id, implicit: true } : null;
  }

  /**
   * Position (mm) of the pole on the busbar if this input is fed by it.
   * Multi-pole devices sit with L1/L2/L3 on three slots, all others with their first
   * line input on one. A fixed phase on the device takes precedence over the busbar.
   */
  busbarSlot(d: Device, inputId: string): number | null {
    const def = this.def(d);
    if (!def.busbarFed || d.phase !== "auto") return null;
    if (railConfig(this.plan, d.field, d.row).busbar === "none") return null;
    const poles = def.inputs.filter((p) => isPoleKind(p.kind));
    if (poles.length) {
      const i = poles.findIndex((p) => p.id === inputId);
      return i < 0 ? null : d.x + i * TE;
    }
    const first = def.inputs.find((p) => p.kind === "L");
    return first?.id === inputId ? d.x : null;
  }

  /** Potential at an input. null = unknown. */
  inputPotential(d: Device, inputId: string, seen = new Set<string>()): Conductor | null {
    const port = this.def(d).inputs.find((p) => p.id === inputId);
    if (!port || port.kind === "ctrl") return null;
    const explicit = d.inputs[inputId];
    if (explicit && this.hasOutput(explicit.from, explicit.port)) {
      return this.outputPotential(explicit.from, explicit.port, seen);
    }
    const slot = this.busbarSlot(d, inputId);
    if (slot != null) {
      const p = this.busbarPhaseAt(d.field, d.row, slot, d.group, seen);
      if (p) return p;
    }
    return nominal(port, d);
  }

  /** Potential at an output of a device or a source. null = unknown. */
  outputPotential(id: string, portId: string, seen = new Set<string>()): Conductor | null {
    if (isSourceId(id)) return this.sources.has(id) && isConductor(portId) ? portId : null;
    const d = this.devices.get(id);
    if (!d) return null;
    const port = this.def(d).outputs.find((p) => p.id === portId);
    if (!port) return null;
    const key = `${id}|${portId}`;
    if (seen.has(key)) return null; // loop in the wiring
    seen.add(key);
    try {
      if (port.from) return this.inputPotential(d, port.from, seen);
      return nominal(port, d);
    } finally {
      seen.delete(key);
    }
  }

  /**
   * Conductor an input requires; null = any line conductor fits.
   * Poles L1/L2/L3 are fixed unless the device allows rotated connection. A single
   * line input follows the device's phase setting or its slot on the busbar.
   */
  requiredConductor(d: Device, inputId: string): Conductor | null {
    const def = this.def(d);
    const port = def.inputs.find((p) => p.id === inputId);
    if (!port || port.kind === "ctrl") return null;
    if (port.kind === "N" || port.kind === "PE") return port.kind;
    if (isPoleKind(port.kind)) return def.permutable ? null : (port.kind as Phase);
    if (d.phase === "L1" || d.phase === "L2" || d.phase === "L3" || d.phase === "N") return d.phase;
    const slot = this.busbarSlot(d, inputId);
    return slot == null ? null : this.busbarPhaseAt(d.field, d.row, slot, d.group);
  }

  /** Whether an output electrically fits an input. */
  accepts(d: Device, inputId: string, fromId: string, portId: string): boolean {
    const port = this.def(d).inputs.find((p) => p.id === inputId);
    const out = this.outputsOf(fromId).find((p) => p.id === portId);
    if (!port || !out) return false;
    if (port.kind === "ctrl") return true;
    const pot = this.outputPotential(fromId, portId);
    const need = this.requiredConductor(d, inputId);
    if (pot == null) {
      // Potential unknown: only the conductor kind has to match.
      return isLineKind(port.kind) ? isLineKind(out.kind) : port.kind === out.kind;
    }
    if (need) return pot === need;
    return isLineKind(port.kind) ? isPhase(pot) : port.kind === pot;
  }

  /** All inputs hanging on an output (wired or via busbar). */
  consumers(id: string, port: string): Consumer[] {
    if (!this.consumerMap) {
      const map = new Map<string, Consumer[]>();
      for (const d of this.ordered()) {
        for (const inp of this.def(d).inputs) {
          const l = this.link(d, inp.id);
          if (!l) continue;
          const key = `${l.from}|${l.port}`;
          let list = map.get(key);
          if (!list) map.set(key, (list = []));
          list.push({ device: d, input: inp.id, implicit: l.implicit });
        }
      }
      this.consumerMap = map;
    }
    return this.consumerMap.get(`${id}|${port}`) ?? [];
  }

  /** All consumers of a device or source, each device once. */
  children(id: string): Device[] {
    const out: Device[] = [];
    for (const p of this.outputsOf(id)) {
      for (const c of this.consumers(id, p.id)) if (!out.includes(c.device)) out.push(c.device);
    }
    return out;
  }

  /** First line input with a source; decides under which device a device hangs in the tree. */
  primaryLink(d: Device): EffectiveLink | null {
    const inputs = this.def(d).inputs;
    for (const want of [isLineKind, (k: PortKind) => k === "N" || k === "PE", () => true]) {
      for (const p of inputs) {
        if (!want(p.kind)) continue;
        const l = this.link(d, p.id);
        if (l) return l;
      }
    }
    return null;
  }

  /** Devices that hang with their main feed on this device or source. */
  primaryChildren(id: string): Device[] {
    if (!this.kids) {
      const map = new Map<string, Device[]>();
      for (const d of this.ordered()) {
        const l = this.primaryLink(d);
        if (!l) continue;
        let list = map.get(l.from);
        if (!list) map.set(l.from, (list = []));
        list.push(d);
      }
      this.kids = map;
    }
    return this.kids.get(id) ?? [];
  }

  /** All paths from a device to the end devices behind it. */
  pathsFrom(start: Device, trail = new Set<string>()): Device[][] {
    if (trail.has(start.id)) return [[start]];
    const next = new Set(trail).add(start.id);
    const kids = this.primaryChildren(start.id);
    if (!kids.length) return [[start]];
    return kids.flatMap((k) => this.pathsFrom(k, next).map((p) => [start, ...p]));
  }

  /** Chain of feeding devices, from the device itself up to the source. */
  chain(d: Device): string[] {
    const ids = [d.id];
    let cur: Device | undefined = d;
    while (cur) {
      const l = this.primaryLink(cur);
      if (!l || ids.includes(l.from)) break;
      ids.push(l.from);
      cur = this.devices.get(l.from);
    }
    return ids;
  }

  /**
   * RCD group of a device: its own, otherwise the one inherited along the feed.
   * Empty if no group is set anywhere in the chain.
   */
  group(d: Device): string {
    const hit = this.groupCache.get(d.id);
    if (hit !== undefined) return hit;
    let result = "";
    for (const id of this.chain(d)) {
      const g = this.devices.get(id)?.group.trim();
      if (g) {
        result = g;
        break;
      }
    }
    this.groupCache.set(d.id, result);
    return result;
  }

  /** RCD that belongs to a group. */
  rcdOfGroup(group: string): Device | null {
    if (!group) return null;
    return this.ordered().find((d) => this.def(d).role === "rcd" && this.group(d) === group) ?? null;
  }

  /** Line conductors present at a device (via inputs, otherwise outputs). */
  phasesOf(d: Device): Conductor[] {
    const def = this.def(d);
    const found: Conductor[] = [];
    const add = (c: Conductor | null) => {
      if (c && !found.includes(c)) found.push(c);
    };
    const ins = def.inputs.filter((p) => p.kind !== "ctrl");
    if (ins.length) ins.forEach((p) => add(this.inputPotential(d, p.id)));
    else def.outputs.forEach((p) => add(this.outputPotential(d.id, p.id)));
    return found;
  }

  /** Short text for lists: "L2", "3P", "N", "–". The settings "3P" and "none" on the device apply as is. */
  phaseText(d: Device): string {
    if (d.phase === "none") return "–";
    if (d.phase === "3P") return "3P";
    const all = this.phasesOf(d);
    const lines = all.filter(isPhase).sort();
    if (lines.length === 3) return "3P";
    if (lines.length) return lines.join("/");
    if (all.includes("N")) return "N";
    if (all.includes("PE")) return "PE";
    return d.phase === "auto" ? "–" : d.phase;
  }
}

function nominal(port: InputPort | OutputPort, d: Device): Conductor | null {
  if (port.kind === "ctrl") return null;
  if (port.kind === "L") return d.phase === "L1" || d.phase === "L2" || d.phase === "L3" || d.phase === "N" ? d.phase : null;
  return port.kind;
}

const isConductor = (v: string): v is Conductor => v === "L1" || v === "L2" || v === "L3" || v === "N" || v === "PE";
const mod3 = (n: number) => ((n % 3) + 3) % 3;
function rotate(start: Phase): Phase[] {
  const i = Math.max(0, PHASES.indexOf(start));
  return [...PHASES.slice(i), ...PHASES.slice(0, i)];
}
