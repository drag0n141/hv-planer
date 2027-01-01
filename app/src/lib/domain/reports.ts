/** Reports: plausibility check, bill of materials, logic plan, circuits. */
import { isSourceId, type Conductor, type Device, type DeviceIcon, type DeviceDef, type Plan, type SymbolKind } from "./types";
import { positionRange, positionText, railWidth, widthText } from "./plan";
import { Wiring, isLineKind, isPhase } from "./wiring";

// ---------- Plausibility check ----------

export interface Issue {
  level: "error" | "warn" | "info";
  text: string;
  deviceId?: string;
}

const EPS = 0.05;

export function checkPlan(plan: Plan, w = new Wiring(plan)): Issue[] {
  const issues: Issue[] = [];
  const name = (d: Device) => `${positionText(d, w.def(d))} · ${d.label || w.def(d).label}`;
  const push = (level: Issue["level"], d: Device, text: string) => issues.push({ level, deviceId: d.id, text: `${name(d)}: ${text}` });
  const devices = w.ordered();

  for (const d of devices) {
    const def = w.def(d);
    if (!plan.defs[d.def]) push("error", d, "Gerätedefinition fehlt im Plan.");
    if (d.field < 0 || d.field >= plan.board.fields || d.row < 0 || d.row >= plan.board.rows || d.x < -EPS || d.x + d.width > railWidth(plan) + EPS) {
      push("error", d, "liegt außerhalb der konfigurierten Verteilung.");
    }

    for (const [inputId, l] of Object.entries(d.inputs)) {
      const port = def.inputs.find((p) => p.id === inputId);
      if (!port) {
        push("error", d, `Verbindung an unbekanntem Eingang „${inputId}“.`);
        continue;
      }
      if (!w.hasOutput(l.from, l.port)) {
        push("error", d, `Eingang ${port.label} verweist auf eine Quelle, die es nicht mehr gibt.`);
        continue;
      }
      const pot = w.outputPotential(l.from, l.port);
      if (pot && !w.accepts(d, inputId, l.from, l.port)) {
        const need = w.requiredConductor(d, inputId) ?? (isLineKind(port.kind) ? "einen Außenleiter" : port.kind);
        push("error", d, `Eingang ${port.label}: falsche Phase – verlangt ${need}, angeschlossen ist ${pot}.`);
      }
    }

    for (const out of def.outputs) {
      const wired = w.consumers(d.id, out.id).filter((c) => !c.implicit);
      if (out.max != null && wired.length > out.max) {
        push("error", d, `Ausgang ${out.label} ist ${wired.length}-fach belegt (höchstens ${out.max}).`);
      }
    }

    if (hasLoop(w, d)) push("error", d, "Verdrahtung bildet eine Schleife.");

    const fed = def.inputs.some((p) => w.link(d, p.id));
    const used = def.outputs.some((p) => w.consumers(d.id, p.id).length > 0);
    if (def.role === "terminal" && !fed) push("warn", d, "Klemme hat keinen zugeordneten Einspeisepfad.");
    if (def.role === "rcd" && !used) push("warn", d, "RCD hat keinen zugeordneten Abgang.");
    if (def.role === "protection" && !used) push("info", d, "Schutzgerät hat kein zugeordnetes Ziel.");
    if ((def.role === "rcd" || def.role === "protection") && def.inputs.length && !fed) push("info", d, "hat keine Einspeisung.");
  }

  for (let f = 0; f < plan.board.fields; f++) {
    for (let r = 0; r < plan.board.rows; r++) {
      const rail = w.onRail(f, r);
      for (let i = 1; i < rail.length; i++) {
        if (rail[i].x < rail[i - 1].x + rail[i - 1].width - EPS) push("error", rail[i], "überlappt mit dem Gerät links daneben.");
      }
    }
  }
  const order = { error: 0, warn: 1, info: 2 };
  return issues.sort((a, b) => order[a.level] - order[b.level]);
}

function hasLoop(w: Wiring, start: Device): boolean {
  const seen = new Set<string>();
  const stack = Object.values(start.inputs).map((l) => l.from);
  while (stack.length) {
    const id = stack.pop()!;
    if (id === start.id) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const d = w.devices.get(id);
    if (d) stack.push(...Object.values(d.inputs).map((l) => l.from));
  }
  return false;
}

// ---------- Bill of materials ----------

export interface BomRow {
  label: string;
  tech: string;
  width: string;
  /** Total width of all pieces. */
  total: string;
  category: string;
  count: number;
  countNew: number;
}

/**
 * Vendor-neutral quantity list: same device type, technical data and width form
 * one line. Placeholders such as "Reserve" are not parts and are left out.
 */
export function buildBom(plan: Plan, onlyNew = false): BomRow[] {
  const rows = new Map<string, BomRow & { sum: number; def?: DeviceDef }>();
  for (const d of plan.devices) {
    if (onlyNew && d.status !== "new") continue;
    const def = plan.defs[d.def];
    if (def?.placeholder) continue;
    const label = def?.label ?? "Unbekanntes Gerät";
    const width = def ? widthText(d.width, def) : `${d.width} mm`;
    const key = [d.def, d.tech.trim(), width].join("\u0000");
    let row = rows.get(key);
    if (!row) rows.set(key, (row = { label, tech: d.tech.trim(), width, total: "", category: def?.category ?? "Sonstiges", count: 0, countNew: 0, sum: 0, def }));
    row.count++;
    row.sum += d.width;
    if (d.status === "new") row.countNew++;
  }
  return [...rows.values()]
    .map(({ sum, def, ...row }) => ({ ...row, total: def ? widthText(sum, def) : `${sum} mm` }))
    .sort((a, b) => a.label.localeCompare(b.label, "de", { numeric: true }) || a.tech.localeCompare(b.tech, "de", { numeric: true }));
}

/** Text that a spreadsheet would run as a formula gets a leading apostrophe. */
const csvCell = (v: string | number) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`;

/** CSV with semicolons and BOM so Excel detects umlauts and columns correctly. */
export function bomCsv(rows: BomRow[]): string {
  const lines = [["Menge", "Bauteil", "Ausführung", "Breite / Stück", "Gesamtbreite"], ...rows.map((r) => [r.count, r.label, r.tech, r.width, r.total])];
  return "\uFEFF" + lines.map((l) => l.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

// ---------- Device list ----------

export interface ListRow {
  id: string;
  position: string;
  device: string;
  tech: string;
  phase: string;
  label: string;
  from: string;
  to: string;
  status: Device["status"];
  /** Effective RCD group (own or inherited). */
  group: string;
  icon?: DeviceIcon;
}

export function deviceList(plan: Plan, w = new Wiring(plan)): ListRow[] {
  return w.ordered().map((d) => {
    const def = w.def(d);
    const group = w.group(d);
    const from: string[] = [];
    for (const p of def.inputs) {
      const l = w.link(d, p.id);
      if (!l) continue;
      const text = `${w.nodeLabel(l.from)}${portSuffix(w, l.from, l.port)}`;
      if (!from.includes(text)) from.push(text);
    }
    const to: string[] = [];
    const multi = def.outputs.length > 1;
    for (const p of def.outputs) {
      for (const c of w.consumers(d.id, p.id)) {
        const text = `${multi ? `${p.label} → ` : ""}${c.device.label || w.def(c.device).label}`;
        if (!to.includes(text)) to.push(text);
      }
    }
    return {
      id: d.id,
      position: positionRange(d, def),
      device: def.label,
      tech: d.tech,
      phase: w.phaseText(d),
      label: d.label,
      from: from.length ? from.join(", ") + (group ? ` · RCD ${group}` : "") : "",
      to: to.join(", "),
      status: d.status,
      group,
      icon: d.icon,
    };
  });
}

function portSuffix(w: Wiring, id: string, port: string): string {
  const outs = w.outputsOf(id);
  if (outs.length <= 1) return "";
  return ` → ${outs.find((p) => p.id === port)?.label ?? port}`;
}

// ---------- Logic plan ----------

export interface TreeNode {
  id: string;
  label: string;
  sub: string;
  /** Conductors through which this node hangs on its parent. */
  via: Conductor[];
  phase: string;
  source: boolean;
  status?: Device["status"];
  children: TreeNode[];
}

export interface LogicTree {
  roots: TreeNode[];
  /** Devices without any connection. */
  loose: Device[];
}

export function logicTree(plan: Plan, w = new Wiring(plan)): LogicTree {
  const parentOf = new Map<string, string>();
  for (const d of plan.devices) {
    const l = w.primaryLink(d);
    if (l) parentOf.set(d.id, l.from);
  }
  const kids = new Map<string, Device[]>();
  for (const d of w.ordered()) {
    const p = parentOf.get(d.id);
    if (!p) continue;
    let list = kids.get(p);
    if (!list) kids.set(p, (list = []));
    list.push(d);
  }
  const build = (id: string, trail: Set<string>): TreeNode => {
    const d = w.devices.get(id);
    const via: Conductor[] = [];
    if (d) {
      const parent = parentOf.get(id);
      for (const p of w.def(d).inputs) {
        const l = w.link(d, p.id);
        const c = l && l.from === parent ? w.outputPotential(l.from, l.port) : null;
        if (c && !via.includes(c)) via.push(c);
      }
    }
    const next = new Set(trail).add(id);
    return {
      id,
      label: w.nodeLabel(id),
      sub: d ? [w.def(d).label !== w.nodeLabel(id) ? w.def(d).label : "", d.tech].filter(Boolean).join(" · ") : "Externe Quelle",
      via,
      phase: d ? w.phaseText(d) : "",
      source: isSourceId(id),
      status: d?.status,
      children: (kids.get(id) ?? []).filter((c) => !next.has(c.id)).map((c) => build(c.id, next)),
    };
  };
  const roots: TreeNode[] = plan.sources.map((s) => build(s.id, new Set()));
  const loose: Device[] = [];
  for (const d of w.ordered()) {
    if (parentOf.has(d.id)) continue;
    if (kids.has(d.id)) roots.push(build(d.id, new Set()));
    else loose.push(d);
  }
  return { roots, loose };
}

// ---------- Circuits (circuit diagram) ----------

export interface CircuitStep {
  id: string;
  label: string;
  sub: string;
  role: string;
  source: boolean;
  /** Device has an N or PE terminal; the conductor runs through it in the circuit diagram. */
  n: boolean;
  pe: boolean;
}

export interface Circuit {
  nr: number;
  /** End device of the circuit. */
  deviceId: string;
  label: string;
  /** Line conductors at the end device. */
  lines: Conductor[];
  /** Origin of N and PE as text, empty if not carried. */
  neutral: string;
  earth: string;
  /** Path from the feed to the end device. */
  steps: CircuitStep[];
  group: string;
}

/**
 * A circuit ends at every device that is fed and feeds nothing further.
 * N and PE are resolved independently of the line path: from the device's own wiring,
 * otherwise from the first upstream device that carries the conductor.
 */
export function circuits(plan: Plan, w = new Wiring(plan)): Circuit[] {
  const out: Circuit[] = [];
  for (const d of w.ordered()) {
    const def = w.def(d);
    if (!def.inputs.some((p) => w.link(d, p.id))) continue;
    if (def.outputs.some((p) => w.consumers(d.id, p.id).length)) continue;
    const chainIds = w.chain(d);
    const steps: CircuitStep[] = [...chainIds].reverse().map((id) => {
      const dev = w.devices.get(id);
      const ports = dev ? [...w.def(dev).inputs, ...w.def(dev).outputs] : [];
      return {
        id,
        label: w.nodeLabel(id),
        sub: dev ? dev.tech : "Quelle",
        role: dev ? w.def(dev).role : "source",
        source: isSourceId(id),
        n: !dev || ports.some((p) => p.kind === "N"),
        pe: !dev || ports.some((p) => p.kind === "PE"),
      };
    });
    const all = w.phasesOf(d);
    const group = chainIds.map((id) => w.devices.get(id)?.group).find(Boolean) ?? "";
    out.push({
      nr: out.length + 1,
      deviceId: d.id,
      label: d.label || def.label,
      lines: all.filter(isPhase).sort(),
      neutral: conductorOrigin(w, d, chainIds, "N"),
      earth: conductorOrigin(w, d, chainIds, "PE"),
      steps,
      group,
    });
  }
  return out;
}

function conductorOrigin(w: Wiring, d: Device, chainIds: string[], c: "N" | "PE"): string {
  const own = w.def(d).inputs.find((p) => p.kind === c);
  if (own) {
    const l = w.link(d, own.id);
    if (l) return w.nodeLabel(l.from);
  }
  // Only devices that carry the conductor at all get an origin.
  const carries = own || w.def(d).role === "protection" || w.def(d).role === "terminal";
  if (!carries) return "";
  for (const id of chainIds.slice(1)) {
    if (w.outputsOf(id).some((p) => p.kind === c)) return w.nodeLabel(id);
  }
  return "";
}

// ---------- Neutral conductor ----------

/**
 * Origin of a device's neutral: own wiring, otherwise the first upstream device
 * with an N output, otherwise the RCD of the (inherited) RCD group.
 */
export function neutralSource(w: Wiring, d: Device): { id: string; how: "wired" | "chain" | "group" } | null {
  const own = w.def(d).inputs.find((p) => p.kind === "N");
  const l = own ? w.link(d, own.id) : null;
  if (l) return { id: l.from, how: "wired" };
  for (const id of w.chain(d).slice(1)) {
    if (!isSourceId(id) && w.outputsOf(id).some((p) => p.kind === "N")) return { id, how: "chain" };
  }
  const rcd = w.rcdOfGroup(w.group(d));
  return rcd && rcd.id !== d.id ? { id: rcd.id, how: "group" } : null;
}

// ---------- Logic plan by RCD group ----------

export interface PathNode {
  id: string;
  label: string;
  sub: string;
  pos: string;
  phase: string;
  role: string;
  symbol: SymbolKind;
  status: Device["status"];
  /** Conductors through which the device hangs on its predecessor. */
  via: Conductor[];
}

export interface LogicRoot {
  rcd: PathNode;
  /** Feed of the RCD as text, e.g. "HAK / EVU (L1, L2, L3, N)". */
  upstream: string[];
  /** Paths behind the RCD, each from the first outgoing device to the end device. */
  paths: PathNode[][];
}

export interface LogicGroup {
  name: string;
  roots: LogicRoot[];
  /** Paths of a group for which no RCD was found as root. */
  loose: PathNode[][];
}

export interface LogicGroups {
  groups: LogicGroup[];
  /** Devices without an RCD group, by their logical connection. */
  ungrouped: PathNode[][];
  depth: number;
}

export function symbolOf(def: DeviceDef): SymbolKind {
  if (def.symbol) return def.symbol;
  const byRole: Record<string, SymbolKind> = { rcd: "rcd", protection: "breaker", switch: "switch", distribution: "distribution", terminal: "terminal", meter: "meter", control: "relay", spd: "spd" };
  return byRole[def.role] ?? "box";
}

function pathNode(w: Wiring, d: Device): PathNode {
  const def = w.def(d);
  const parent = w.primaryLink(d)?.from;
  const via: Conductor[] = [];
  for (const p of def.inputs) {
    const l = w.link(d, p.id);
    const c = l && l.from === parent ? w.outputPotential(l.from, l.port) : null;
    if (c && !via.includes(c)) via.push(c);
  }
  return {
    id: d.id,
    label: d.label || def.label,
    sub: [d.label ? def.label : "", d.tech].filter(Boolean).join(" · "),
    pos: `F${d.field + 1} R${d.row + 1}`,
    phase: w.phaseText(d),
    role: def.role,
    symbol: symbolOf(def),
    status: d.status,
    via,
  };
}

function upstreamText(w: Wiring, d: Device): string[] {
  const bySource = new Map<string, string[]>();
  for (const p of w.def(d).inputs) {
    const l = w.link(d, p.id);
    if (!l) continue;
    const list = bySource.get(l.from) ?? [];
    list.push(w.outputsOf(l.from).find((o) => o.id === l.port)?.label ?? l.port);
    bySource.set(l.from, list);
  }
  return [...bySource].map(([id, ports]) => `${w.nodeLabel(id)} (${ports.join(", ")})`);
}

export function logicGroups(plan: Plan, w = new Wiring(plan)): LogicGroups {
  const names = [...new Set(plan.devices.map((d) => w.group(d)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
  const node = (d: Device) => pathNode(w, d);
  let depth = 1;
  const keep = (rows: Device[][]) => {
    for (const r of rows) depth = Math.max(depth, r.length);
    return rows.map((r) => r.map(node));
  };

  const groups: LogicGroup[] = names.map((name) => {
    const members = w.ordered().filter((d) => w.group(d) === name);
    const inGroup = new Set(members.map((d) => d.id));
    const rcds = members.filter((d) => w.def(d).role === "rcd" && d.group.trim() === name);
    const roots: LogicRoot[] = rcds.map((rcd) => ({
      rcd: node(rcd),
      upstream: upstreamText(w, rcd),
      paths: keep(
        w
          .primaryChildren(rcd.id)
          .filter((d) => inGroup.has(d.id))
          .flatMap((d) => w.pathsFrom(d)),
      ),
    }));
    let loose: PathNode[][] = [];
    if (!rcds.length) {
      const heads = members.filter((d) => {
        const parent = w.primaryLink(d)?.from;
        return !parent || !inGroup.has(parent);
      });
      loose = keep(heads.flatMap((h) => w.pathsFrom(h)));
    }
    return { name, roots, loose };
  });

  const rest = w.ordered().filter((d) => !w.group(d));
  const restIds = new Set(rest.map((d) => d.id));
  const heads = rest.filter((d) => {
    const parent = w.primaryLink(d)?.from;
    return !parent || !restIds.has(parent);
  });
  const ungrouped = keep(heads.flatMap((h) => w.pathsFrom(h).map((p) => p.filter((x) => restIds.has(x.id)))).filter((p) => p.length));
  return { groups, ungrouped, depth };
}

// ---------- Circuit diagram: one sheet per RCD ----------

export interface SheetColumn {
  /** First device behind the RCD or the feed. */
  first: PathNode;
  /** Line conductors of the column: one or three. */
  lines: (Conductor | null)[];
  /** Devices between the first device and the end device. */
  middle: PathNode[];
  /** End devices; for a three-pole outgoing circuit up to three, one per pole. */
  ends: (PathNode | null)[];
}

export interface CircuitSheet {
  kind: "rcd" | "plain" | "spd";
  title: string;
  subtitle: string;
  rcd: PathNode | null;
  /** Phases actually present at the RCD poles L1/L2/L3. */
  rcdLines: (Conductor | null)[];
  rcdHasN: boolean;
  upstream: string[];
  columns: SheetColumn[];
  note: string;
}

function linesOf(w: Wiring, d: Device): (Conductor | null)[] {
  const def = w.def(d);
  const ins = def.inputs.filter((p) => isLineKind(p.kind));
  if (ins.length) return ins.map((p) => w.inputPotential(d, p.id));
  return def.outputs.filter((p) => isLineKind(p.kind)).map((p) => w.outputPotential(d.id, p.id));
}

function columnsFrom(w: Wiring, rows: Device[][]): SheetColumn[] {
  const node = (d: Device) => pathNode(w, d);
  const byFirst = new Map<string, Device[][]>();
  for (const row of rows) {
    if (!row.length) continue;
    const list = byFirst.get(row[0].id) ?? [];
    list.push(row);
    byFirst.set(row[0].id, list);
  }
  const cols: SheetColumn[] = [];
  for (const group of byFirst.values()) {
    const first = group[0][0];
    const lines = linesOf(w, first);
    if (lines.length >= 3) {
      // Three-pole outgoing circuit: one circuit, the end devices sit below per pole.
      const ends = group.map((r) => (r.length > 1 ? node(r[r.length - 1]) : null)).filter((x): x is PathNode => !!x);
      cols.push({ first: node(first), lines: lines.slice(0, 3), middle: [], ends: [ends[0] ?? null, ends[1] ?? null, ends[2] ?? null] });
    } else {
      for (const row of group) {
        cols.push({ first: node(first), lines: [lines[0] ?? null], middle: row.slice(1, -1).map(node), ends: [row.length > 1 ? node(row[row.length - 1]) : null] });
      }
    }
  }
  return cols;
}

export function circuitSheets(plan: Plan, w = new Wiring(plan)): CircuitSheet[] {
  const sheets: CircuitSheet[] = [];
  const node = (d: Device) => pathNode(w, d);
  const all = w.ordered();

  const spds = all.filter((d) => w.def(d).role === "spd");
  if (spds.length) {
    sheets.push({
      kind: "spd",
      title: "Zentraler Überspannungsschutz",
      subtitle: "parallel am Einspeisepunkt",
      rcd: null,
      rcdLines: [],
      rcdHasN: false,
      upstream: [],
      columns: spds.map((d) => ({ first: { ...node(d), sub: [d.tech, ...upstreamText(w, d)].filter(Boolean).join(" · ") }, lines: linesOf(w, d).slice(0, 3), middle: [], ends: [] })),
      note: "Der Überspannungsschutz wird parallel dargestellt. Nicht zugeordnete N-/PE-Verbindungen werden nicht erfunden.",
    });
  }

  const isRoot = (d: Device) => w.def(d).role === "rcd" && w.primaryChildren(d.id).length > 0;
  /** Paths behind a device; a downstream RCD with its own sheet ends the path. */
  const paths = (start: Device, trail = new Set<string>()): Device[][] => {
    if (trail.has(start.id) || isRoot(start)) return [[start]];
    const next = new Set(trail).add(start.id);
    const kids = w.primaryChildren(start.id);
    if (!kids.length) return [[start]];
    return kids.flatMap((k) => paths(k, next).map((p) => [start, ...p]));
  };

  for (const rcd of all.filter(isRoot)) {
    const group = w.group(rcd);
    const def = w.def(rcd);
    const poles = def.outputs.filter((p) => isLineKind(p.kind));
    sheets.push({
      kind: "rcd",
      title: group ? `RCD-Gruppe ${group}` : rcd.label || def.label,
      subtitle: [rcd.tech, group ? rcd.label || def.label : "", `F${rcd.field + 1} R${rcd.row + 1}`].filter(Boolean).join(" · "),
      rcd: node(rcd),
      rcdLines: poles.map((p) => w.outputPotential(rcd.id, p.id)),
      rcdHasN: def.outputs.some((p) => p.kind === "N"),
      upstream: upstreamText(w, rcd),
      columns: columnsFrom(w, w.primaryChildren(rcd.id).flatMap((k) => paths(k))),
      note: def.outputs.some((p) => p.kind === "N") ? `N der nachgeordneten Stromkreise gehört zum Neutralleiter-Abgang von ${rcd.label || def.label}${group ? ` (RCD ${group})` : ""}.` : "",
    });
  }

  // Circuits that hang on no RCD
  const underRcd = (d: Device) => w.chain(d).slice(1).some((id) => {
    const x = w.devices.get(id);
    return !!x && w.def(x).role === "rcd";
  });
  const heads = all.filter((d) => {
    const role = w.def(d).role;
    if (role === "rcd" || role === "spd" || underRcd(d)) return false;
    const parent = w.primaryLink(d)?.from;
    const parentDev = parent ? w.devices.get(parent) : undefined;
    return (!!parent || w.primaryChildren(d.id).length > 0) && !parentDev;
  });
  const plainRows = heads
    .flatMap((h) => paths(h))
    .filter((row) => !isRoot(row[row.length - 1]))
    .map((row) => {
      // Leave out upstream distribution: the circuit starts at the first protective device.
      const i = row.findIndex((d) => w.def(d).role === "protection");
      return i > 0 ? row.slice(i) : row;
    });
  if (plainRows.length) {
    sheets.push({
      kind: "plain",
      title: "Ohne RCD",
      subtitle: "Stromkreise, die an keinem RCD hängen",
      rcd: null,
      rcdLines: [],
      rcdHasN: false,
      upstream: [],
      columns: columnsFrom(w, plainRows),
      note: "",
    });
  }
  return sheets;
}


