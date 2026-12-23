import { describe, expect, it } from "vitest";
// @ts-ignore – plain JS data file of the server
import { BUILTIN_CATALOG } from "../../../../server/src/catalog-builtin.js";
import { importLegacy, isLegacyPlan, loadPlanData } from "./legacy";
import {
  addSource,
  autoConnect,
  balancePhases,
  clearPlan,
  connect,
  connectGroup,
  duplicateDevice,
  isFree,
  moveDevice,
  placeDevice,
  railUsage,
  refreshDef,
  removeDevice,
  resizeDevice,
  setBoard,
  setRail,
  summarize,
  swapRows,
  updateDevice,
} from "./plan";
import { bomCsv, buildBom, checkPlan, circuitSheets, circuits, deviceList, logicGroups, logicTree, neutralSource } from "./reports";
import { TE, emptyPlan, type DeviceDef, type Plan } from "./types";
import { Wiring } from "./wiring";

const catalog = BUILTIN_CATALOG as DeviceDef[];
const def = (id: string) => catalog.find((d) => d.id === `builtin:${id}`)!;

function place(plan: Plan, type: string, row: number, te: number, field = 0): [Plan, string] {
  const r = placeDevice(plan, def(type), field, row, te * TE);
  if (!r) throw new Error(`kein Platz für ${type}`);
  return [r.plan, r.id];
}

/** Source → RCD 4P → three MCBs on a 3P busbar, terminal behind the first MCB. */
function sample() {
  let plan = emptyPlan("Test");
  const src = addSource(plan, "HAK");
  plan = src.plan;
  let rcd: string, a: string, b: string, c: string, term: string;
  [plan, rcd] = place(plan, "rcd4", 0, 0);
  [plan, a] = place(plan, "ls1", 0, 4);
  [plan, b] = place(plan, "ls1", 0, 5);
  [plan, c] = place(plan, "ls1", 0, 6);
  [plan, term] = place(plan, "term3", 1, 0);
  plan = autoConnect(plan, rcd, src.id);
  plan = connect(plan, term, "L", { from: a, port: "OUT" });
  return { plan, src: src.id, rcd, a, b, c, term };
}

describe("Katalog", () => {
  it("hat eindeutige IDs und in sich stimmige Anschlüsse", () => {
    expect(new Set(catalog.map((d) => d.id)).size).toBe(catalog.length);
    for (const d of catalog) {
      const inputs = new Set(d.inputs.map((p) => p.id));
      expect(inputs.size, d.id).toBe(d.inputs.length);
      expect(new Set(d.outputs.map((p) => p.id)).size, d.id).toBe(d.outputs.length);
      for (const o of d.outputs) if (o.from) expect(inputs.has(o.from), `${d.id}.${o.id}`).toBe(true);
    }
  });
});

describe("Platzieren", () => {
  it("rastet auf ganze TE und schiebt belegte Nachbarn nach rechts", () => {
    let plan = emptyPlan();
    let a: string, b: string;
    [plan, a] = place(plan, "ls1", 0, 2.2);
    expect(plan.devices[0].x).toBe(2 * TE);
    [plan, b] = place(plan, "ls1", 0, 2);
    expect(plan.devices.find((d) => d.id === b)!.x).toBe(2 * TE);
    expect(plan.devices.find((d) => d.id === a)!.x).toBe(3 * TE);
    expect(isFree(plan, 0, 0, 2 * TE, TE)).toBe(false);
    expect(railUsage(plan, 0, 0)).toBe("2 / 12 TE");
  });

  it("lehnt ab, wenn die Reihe voll ist", () => {
    let plan = emptyPlan();
    plan = setBoard(plan, { fields: 1, rows: 1, te: 6 });
    [plan] = place(plan, "rcd4", 0, 0);
    [plan] = place(plan, "rcd2", 0, 4);
    expect(placeDevice(plan, def("ls1"), 0, 0, 0)).toBeNull();
  });

  it("fängt Reihenklemmen an Nachbarkanten", () => {
    let plan = emptyPlan();
    [plan] = place(plan, "term1", 0, 0);
    const r = placeDevice(plan, def("term1"), 0, 0, 6.4)!;
    expect(r.plan.devices[1].x).toBeCloseTo(5.2);
  });

  it("verschiebt, dupliziert, ändert Breite und löscht samt Verbindungen", () => {
    const s = sample();
    const moved = moveDevice(s.plan, s.c, 0, 1, 2 * TE)!;
    expect(moved.devices.find((d) => d.id === s.c)).toMatchObject({ row: 1, x: 2 * TE });
    const dup = duplicateDevice(updateDevice(s.plan, s.term, { label: "X1" }), s.term)!;
    expect(dup.plan.devices.find((d) => d.id === dup.id)).toMatchObject({ x: 5.2, inputs: {}, label: "X1 Kopie" });
    // Every device can be resized; neighbours move to the right
    const wide = resizeDevice(s.plan, s.a, 2 * TE)!;
    const x = (id: string) => wide.devices.find((d) => d.id === id)!.x / TE;
    expect([x(s.a), x(s.b), x(s.c)]).toEqual([4, 6, 7]);
    expect(wide.devices.find((d) => d.id === s.a)!.width).toBe(2 * TE);
    expect(resizeDevice(s.plan, s.a, 0.2 * TE)!.devices.find((d) => d.id === s.a)!.width).toBe(0.5 * TE);
    expect(resizeDevice(s.plan, s.c, 12 * TE)).toBeNull(); // does not fit up to the end of the row
    expect(resizeDevice(s.plan, s.term, 6.25)!.devices.find((d) => d.id === s.term)!.width).toBe(6.3);
    const gone = removeDevice(s.plan, s.a);
    expect(gone.devices.find((d) => d.id === s.term)!.inputs).toEqual({});
    expect(s.plan.devices.find((d) => d.id === s.term)!.inputs.L).toBeDefined(); // original unchanged
    expect(clearPlan(s.plan)).toMatchObject({ name: "Test", devices: [], sources: [], rails: {}, defs: {} });
  });

  it("lehnt ab, wenn auch Schieben nicht reicht", () => {
    let plan = emptyPlan();
    plan = setBoard(plan, { fields: 1, rows: 1, te: 6 });
    let a: string;
    [plan] = place(plan, "rcd4", 0, 0);
    [plan, a] = place(plan, "ls1", 0, 4);
    expect(moveDevice(plan, a, 0, 0, 0)!.devices.map((d) => d.x / TE).sort()).toEqual([0, 1]);
    [plan] = place(plan, "ls1", 0, 5);
    expect(placeDevice(plan, def("ls1"), 0, 0, 2 * TE)).toBeNull();
  });

  it("entfernt beim Verkleinern Geräte außerhalb und tauscht Reihen", () => {
    const s = sample();
    const small = setBoard(s.plan, { fields: 1, rows: 1, te: 12 });
    expect(small.devices.some((d) => d.id === s.term)).toBe(false);
    const swapped = swapRows(s.plan, 0, 0, 1);
    expect(swapped.devices.find((d) => d.id === s.term)!.row).toBe(0);
    expect(swapped.rails["0:1"].busbar).toBe("3P");
    expect(swapped.rails["0:0"]).toBeUndefined();
  });
});

describe("Phasen und Stromschiene", () => {
  it("legt beim Setzen eines RCD 4P eine 3P-Schiene an und verteilt die Phasen", () => {
    const s = sample();
    const w = new Wiring(s.plan);
    expect(s.plan.rails["0:0"]).toEqual({ busbar: "3P", start: "L1" });
    expect([s.a, s.b, s.c].map((id) => w.phaseText(w.devices.get(id)!))).toEqual(["L1", "L2", "L3"]);
  });

  it("leitet die Einspeisung über die Schiene aus dem RCD ab", () => {
    const s = sample();
    const w = new Wiring(s.plan);
    expect(w.link(w.devices.get(s.b)!, "IN")).toEqual({ from: s.rcd, port: "L2", implicit: true });
    expect(w.children(s.rcd).map((d) => d.id)).toEqual([s.a, s.b, s.c]);
  });

  it("übernimmt eine verdrehte Phasenfolge hinter dem RCD", () => {
    const s = sample();
    let plan = connect(s.plan, s.rcd, "L1", { from: s.src, port: "L2" });
    plan = connect(plan, s.rcd, "L2", { from: s.src, port: "L3" });
    plan = connect(plan, s.rcd, "L3", { from: s.src, port: "L1" });
    const w = new Wiring(plan);
    expect([s.a, s.b, s.c].map((id) => w.phaseText(w.devices.get(id)!))).toEqual(["L2", "L3", "L1"]);
    expect(w.phaseText(w.devices.get(s.term)!)).toBe("L2");
    // The RCD's terminal L1 stays L1 but carries L2.
    expect(w.link(w.devices.get(s.a)!, "IN")!.port).toBe("L1");
  });

  it("beachtet Startphase, 1P-Schienen und feste Phasen", () => {
    let plan = emptyPlan();
    let a: string, b: string;
    [plan, a] = place(plan, "ls1", 0, 0);
    [plan, b] = place(plan, "ls1", 0, 1);
    expect(new Wiring(plan).phaseText(plan.devices[0])).toBe("–");
    plan = setRail(plan, 0, 0, { busbar: "3P", start: "L3" });
    let w = new Wiring(plan);
    expect([a, b].map((id) => w.phaseText(w.devices.get(id)!))).toEqual(["L3", "L1"]);
    plan = setRail(plan, 0, 0, { busbar: "1P", start: "L2" });
    w = new Wiring(plan);
    expect([a, b].map((id) => w.phaseText(w.devices.get(id)!))).toEqual(["L2", "L2"]);
    plan = setRail(plan, 0, 0, { busbar: "none" });
    plan.devices[0].phase = "L3";
    expect(new Wiring(plan).phaseText(plan.devices[0])).toBe("L3");
  });

  it("1-phasige Schiene hinter einem RCD 4P folgt der eingestellten Phase", () => {
    const s = sample();
    let plan = setRail(s.plan, 0, 0, { busbar: "1P", start: "L2" });
    let w = new Wiring(plan);
    expect([s.a, s.b, s.c].map((id) => w.phaseText(w.devices.get(id)!))).toEqual(["L2", "L2", "L2"]);
    expect(w.link(w.devices.get(s.a)!, "IN")).toEqual({ from: s.rcd, port: "L2", implicit: true });
    // fed with rotated phases: pole L2 of the RCD carries L3
    plan = connect(plan, s.rcd, "L2", { from: s.src, port: "L3" });
    w = new Wiring(plan);
    expect(w.phaseText(w.devices.get(s.a)!)).toBe("L3");
  });

  it("trennt Schienenabschnitte nach RCD-Gruppe", () => {
    let plan = emptyPlan();
    plan = setBoard(plan, { fields: 1, rows: 1, te: 24 });
    let r1: string, r2: string, ls: string;
    [plan, r1] = place(plan, "rcd4", 0, 0);
    [plan, r2] = place(plan, "rcd4", 0, 8);
    [plan, ls] = place(plan, "ls1", 0, 12);
    let w = new Wiring(plan);
    expect(w.link(w.devices.get(ls)!, "IN")!.from).toBe(r2);
    plan.devices.find((d) => d.id === r1)!.group = "A";
    plan.devices.find((d) => d.id === r2)!.group = "B";
    plan.devices.find((d) => d.id === ls)!.group = "A";
    w = new Wiring(plan);
    expect(w.link(w.devices.get(ls)!, "IN")!.from).toBe(r1);
  });

  it("verteilt Startphasen beim Ausgleichen reihum", () => {
    let plan = emptyPlan();
    for (const r of [0, 1, 2]) plan = setRail(plan, 0, r, { busbar: "3P" });
    expect([0, 1, 2].map((r) => balancePhases(plan).rails[`0:${r}`].start)).toEqual(["L1", "L3", "L2"]);
  });

  it("bricht bei Schleifen ab statt endlos zu rechnen", () => {
    let plan = emptyPlan();
    let a: string, b: string;
    [plan, a] = place(plan, "relais", 0, 0);
    [plan, b] = place(plan, "relais", 0, 2);
    plan = connect(plan, a, "IN", { from: b, port: "OUT" });
    plan = connect(plan, b, "IN", { from: a, port: "OUT" });
    const w = new Wiring(plan);
    expect(w.phaseText(w.devices.get(a)!)).toBe("–");
    expect(checkPlan(plan).some((i) => i.text.includes("Schleife"))).toBe(true);
    expect(() => logicTree(plan)).not.toThrow();
    expect(() => circuits(plan)).not.toThrow();
  });
});

describe("Verdrahten", () => {
  it("verbindet mehrpolige Geräte passend und achtet auf belegte Ausgänge", () => {
    const s = sample();
    expect(s.plan.devices.find((d) => d.id === s.rcd)!.inputs).toEqual({
      L1: { from: s.src, port: "L1" },
      L2: { from: s.src, port: "L2" },
      L3: { from: s.src, port: "L3" },
      N: { from: s.src, port: "N" },
    });
    // Second terminal on the same MCB: the output is already taken (max 1).
    let plan = s.plan;
    let t2: string;
    [plan, t2] = place(plan, "term1", 1, 1);
    plan = autoConnect(plan, t2, s.a);
    expect(plan.devices.find((d) => d.id === t2)!.inputs).toEqual({});
  });
});

describe("Auswertungen", () => {
  it("meldet offene und falsche Verbindungen", () => {
    const s = sample();
    let plan = connect(s.plan, s.term, "N", { from: s.a, port: "OUT" });
    plan = connect(plan, s.term, "PE", { from: "d999", port: "X" });
    const texts = checkPlan(plan).map((i) => `${i.level}:${i.text}`);
    expect(texts.some((t) => t.startsWith("error") && t.includes("verlangt N, angeschlossen ist L1"))).toBe(true);
    expect(texts.some((t) => t.startsWith("error") && t.includes("nicht mehr gibt"))).toBe(true);
    expect(texts.some((t) => t.startsWith("info") && t.includes("kein zugeordnetes Ziel"))).toBe(true);
    expect(checkPlan(s.plan).filter((i) => i.level === "error")).toEqual([]);
  });

  it("baut Stückliste, CSV und Elementliste", () => {
    const s = sample();
    let plan = structuredClone(s.plan);
    plan.devices.find((d) => d.id === s.c)!.status = "new";
    [plan] = place(plan, "reserve", 2, 0);
    const ls = buildBom(plan).find((r) => r.label === "LS 1P")!;
    expect(ls).toMatchObject({ count: 3, countNew: 1, width: "1 TE", total: "3 TE" });
    expect(buildBom(plan).some((r) => r.label === "Reserve")).toBe(false); // placeholder, not a part
    expect(buildBom(plan, true)).toHaveLength(1);
    const csv = bomCsv(buildBom(plan));
    expect(csv.startsWith('\uFEFF"Menge";"Bauteil";"Ausführung";"Breite / Stück";"Gesamtbreite"')).toBe(true);
    expect(csv).toContain('"3";"LS 1P";"B16";"1 TE";"3 TE"');
    const row0 = buildBom(plan)[0];
    expect(bomCsv([{ ...row0, label: '=HYPERLINK("x")', tech: "-1" }])).toContain(`"'=HYPERLINK(""x"")";"'-1"`);
    expect(csv).toContain('"1";"Reihenklemme 3P";"L/N/PE";"5,2 mm";"5,2 mm"');
    const row = deviceList(plan).find((r) => r.id === s.term)!;
    expect(row).toMatchObject({ position: "F1 R2 · 0,0–5,2 mm", phase: "L1", from: "LS 1P" });
    const rcd = deviceList(plan).find((r) => r.id === s.rcd)!;
    expect(rcd.position).toBe("F1 R1 · TE 1–4");
    expect(rcd.from).toBe("HAK → L1, HAK → L2, HAK → L3, HAK → N");
    expect(rcd.to).toBe("L1 → LS 1P, L2 → LS 1P, L3 → LS 1P");
  });

  it("bildet Logikplan und Stromkreise", () => {
    const s = sample();
    const tree = logicTree(s.plan);
    expect(tree.roots).toHaveLength(1);
    expect(tree.roots[0].children[0].id).toBe(s.rcd);
    expect(tree.roots[0].children[0].children.map((n) => n.id)).toEqual([s.a, s.b, s.c]);
    expect(tree.roots[0].children[0].children[0].children[0]).toMatchObject({ id: s.term, via: ["L1"] });
    const list = circuits(s.plan);
    expect(list).toHaveLength(3);
    const first = list.find((c) => c.deviceId === s.term)!;
    expect(first.steps.map((x) => x.id)).toEqual([s.src, s.rcd, s.a, s.term]);
    expect(first).toMatchObject({ lines: ["L1"], neutral: "RCD 4P" });
    // N runs through RCD and terminal, bypasses the MCB 1P; only the terminal carries PE
    expect(first.steps.map((x) => [x.n, x.pe])).toEqual([[true, true], [true, false], [false, false], [true, true]]);
  });

  it("fasst Belegung, Phasen und Einspeisung zusammen", () => {
    const s = sample();
    expect(summarize(s.plan)).toMatchObject({ devices: 5, phases: { L1: 3, L2: 2, L3: 2 }, linked: 5, unlinked: 0, usedMM: 131.2 });
  });
});

describe("Katalogänderungen", () => {
  it("aktualisiert die Momentaufnahme und löst Verbindungen zu entfernten Anschlüssen", () => {
    const s = sample();
    expect(s.plan.defs["builtin:term3"].inputs).toHaveLength(3);
    const slim = { ...def("term3"), inputs: def("term3").inputs.filter((p) => p.id !== "L"), outputs: [] };
    const plan = refreshDef(s.plan, slim);
    expect(plan.devices.find((d) => d.id === s.term)!.inputs).toEqual({});
  });
});

describe("Import alter Pläne", () => {
  const legacy = {
    version: "6.66",
    projectName: "Altbau",
    externalSources: [{ id: -1, externalSource: true, label: "HAK / EVU" }],
    nextSourceId: -2,
    fields: 1,
    rows: 3,
    te: 12,
    phaseStarts: { "0:0": "L2" },
    rowRailModes: { "0:0": "3P" },
    nextId: 8,
    devices: [
      { id: 1, type: "rcd4", label: "RCD 4P", tech: "40A / 30mA", mode: "te", widthTE: 4, phase: "3P", group: "A", inputFrom: null, inputPort: "OUT", field: 0, row: 0, xMM: 0,
        multiInputs: { L1: { sourceId: -1, sourcePort: "L1" }, L2: { sourceId: -1, sourcePort: "L2" }, L3: { sourceId: -1, sourcePort: "L3" }, N: { sourceId: -1, sourcePort: "N" } } },
      { id: 2, type: "ls1", label: "Küche", tech: "B16A", mode: "te", widthTE: 1, phase: "auto", group: "A", inputFrom: 1, inputPort: "L2", installStatus: "new", field: 0, row: 0, xMM: 72 },
      { id: 3, type: "ls3", label: "Herd", tech: "3×B16A", mode: "te", widthTE: 3, phase: "3P", inputFrom: 1, inputPort: "L1", field: 0, row: 0, xMM: 90 },
      { id: 4, type: "term3", label: "X1", tech: "L/N/PE", mode: "mm", widthMM: 5.2, phase: "auto", inputFrom: 2, inputPort: "OUT", field: 0, row: 1, xMM: 0 },
      { id: 5, type: "term1", label: "X2", tech: "1P", mode: "mm", widthMM: 5.2, phase: "auto", inputFrom: 4, inputPort: "OUT", field: 0, row: 1, xMM: 5.2 },
      { id: 6, type: "wallbox_xy", label: "Lastmanager", tech: "", widthTE: 2, phase: "none", field: 0, row: 2, slot: 3 },
      { id: 7, type: "change", label: "Umschalter", tech: "4P", widthTE: 4, phase: "3P", field: 0, row: 2, xMM: 90, multiInputs: { N2: { sourceId: -1, sourcePort: "N" } } },
    ],
  };

  it("erkennt das Altformat", () => {
    expect(isLegacyPlan(legacy)).toBe(true);
    expect(isLegacyPlan(emptyPlan())).toBe(false);
  });

  it("übernimmt Geometrie, Schienen, Quellen und Verdrahtung", () => {
    const huge = { fields: 1e9, rows: -3, te: "x" };
    expect(loadPlanData({ schema: 2, devices: [], board: huge }, catalog).plan.board).toEqual({ fields: 8, rows: 1, te: 6 });
    expect(loadPlanData({ ...legacy, ...huge }, catalog).plan.board).toEqual({ fields: 8, rows: 1, te: 12 });
    const { plan, legacy: wasLegacy } = loadPlanData(legacy, catalog);
    expect(wasLegacy).toBe(true);
    expect(plan).toMatchObject({ name: "Altbau", board: { fields: 1, rows: 3, te: 12 }, rails: { "0:0": { busbar: "3P", start: "L2" } }, seq: 8 });
    expect(plan.sources).toEqual([{ id: "s1", label: "HAK / EVU" }]);
    const by = (id: string) => plan.devices.find((d) => d.id === id)!;
    expect(by("d1")).toMatchObject({ def: "builtin:rcd4", label: "", group: "A", width: 72 });
    expect(by("d1").inputs.N).toEqual({ from: "s1", port: "N" });
    expect(by("d2")).toMatchObject({ label: "Küche", status: "new", phase: "auto", inputs: { IN: { from: "d1", port: "L2" } } });
    expect(by("d3").inputs).toEqual({ L1: { from: "d1", port: "L1" }, L2: { from: "d1", port: "L2" }, L3: { from: "d1", port: "L3" } });
    expect(by("d4").inputs).toEqual({ L: { from: "d2", port: "OUT" } });
    expect(by("d5").inputs).toEqual({ IN: { from: "d4", port: "L" } });
    expect(by("d6")).toMatchObject({ def: "legacy:wallbox_xy", x: 54, width: 36 });
    expect(by("d7").inputs).toEqual({ "N.2": { from: "s1", port: "N" } });
    const w = new Wiring(plan);
    expect(w.phaseText(by("d5"))).toBe("L2");
    expect(by("d1").phase).toBe("auto"); // "3P" was just the type's default
    expect(by("d6").phase).toBe("none"); // set by the user, stays
    expect(w.group(by("d5"))).toBe("A"); // inherited via MCB and RCD
    expect(checkPlan(plan).filter((i) => i.level === "error")).toEqual([]);
  });

  it("verarbeitet den Import ohne Katalog nicht kaputt", () => {
    const plan = importLegacy(legacy, []);
    expect(plan.devices).toHaveLength(7);
    expect(Object.keys(plan.defs).every((k) => k.startsWith("legacy:"))).toBe(true);
  });
});

describe("RCD-Gruppen", () => {
  it("vererbt die Gruppe entlang der Einspeisung und findet den N-Pfad", () => {
    const s = sample();
    const plan = updateDevice(s.plan, s.rcd, { group: "A" });
    const w = new Wiring(plan);
    expect([s.a, s.b, s.term].map((id) => w.group(w.devices.get(id)!))).toEqual(["A", "A", "A"]);
    expect(w.rcdOfGroup("A")!.id).toBe(s.rcd);
    expect(neutralSource(w, w.devices.get(s.term)!)).toEqual({ id: s.rcd, how: "chain" });
    expect(deviceList(plan).find((r) => r.id === s.term)!.from).toBe("LS 1P · RCD A");
    // an own group takes precedence
    const own = updateDevice(plan, s.b, { group: "B" });
    expect(new Wiring(own).group(own.devices.find((d) => d.id === s.b)!)).toBe("B");
  });
});

describe("Phasenprüfung", () => {
  it("lässt feste Pole nur mit der passenden Phase zu, vertauschbare mit jeder", () => {
    const s = sample();
    let plan = s.plan;
    let hlak: string;
    [plan, hlak] = place(plan, "hla", 2, 0);
    let w = new Wiring(plan);
    const h = w.devices.get(hlak)!;
    expect(w.accepts(h, "L1", s.src, "L1")).toBe(true);
    expect(w.accepts(h, "L1", s.src, "L2")).toBe(false);
    expect(w.accepts(h, "L1", s.src, "N")).toBe(false);
    const rcd = w.devices.get(s.rcd)!;
    expect(w.accepts(rcd, "L1", s.src, "L3")).toBe(true); // RCD 4P: rotated connection allowed
    expect(w.accepts(rcd, "N", s.src, "L3")).toBe(false);
    // MCB on the L2 slot of the busbar only accepts L2
    const b = w.devices.get(s.b)!;
    expect(w.requiredConductor(b, "IN")).toBe("L2");
    expect(w.accepts(b, "IN", s.rcd, "L2")).toBe(true);
    expect(w.accepts(b, "IN", s.rcd, "L1")).toBe(false);
    // a fixed phase on the device takes precedence over the busbar
    plan = updateDevice(plan, s.b, { phase: "L3" });
    w = new Wiring(plan);
    expect(w.requiredConductor(w.devices.get(s.b)!, "IN")).toBe("L3");
    expect(w.phaseText(w.devices.get(s.b)!)).toBe("L3");
    expect(new Wiring(updateDevice(plan, s.b, { phase: "none" })).phaseText(b)).toBe("L2");
    const none = updateDevice(plan, s.b, { phase: "none" });
    expect(new Wiring(none).phaseText(none.devices.find((d) => d.id === s.b)!)).toBe("–");
  });

  it("meldet eine falsch aufgelegte Phase und überspringt sie beim Sammelverbinden", () => {
    const s = sample();
    let plan = s.plan;
    let hlak: string;
    [plan, hlak] = place(plan, "hla", 2, 0);
    const bad = connect(plan, hlak, "L1", { from: s.src, port: "L2" });
    expect(checkPlan(bad).some((i) => i.level === "error" && i.text.includes("falsche Phase – verlangt L1"))).toBe(true);
    const auto = autoConnect(plan, hlak, s.src);
    expect(auto.devices.find((d) => d.id === hlak)!.inputs).toEqual({ L1: { from: s.src, port: "L1" }, L2: { from: s.src, port: "L2" }, L3: { from: s.src, port: "L3" } });
  });

  it("hängt verdrahtete Abgänge um, wenn die Startphase der Schiene wechselt", () => {
    const s = sample();
    let plan = connect(s.plan, s.a, "IN", { from: s.rcd, port: "L1" });
    plan = setRail(plan, 0, 0, { start: "L3" });
    expect(plan.devices.find((d) => d.id === s.a)!.inputs.IN).toEqual({ from: s.rcd, port: "L3" });
    plan = balancePhases(plan);
    expect(plan.devices.find((d) => d.id === s.a)!.inputs.IN).toEqual({ from: s.rcd, port: "L1" });
  });
});

describe("Abgangssätze", () => {
  it("verbindet einen kompletten Abgang einer Abzweigklemme mit einem RCD", () => {
    let plan = emptyPlan();
    plan = setBoard(plan, { fields: 1, rows: 2, te: 18 });
    let hlak: string, rcd: string;
    [plan, hlak] = place(plan, "hlak5_1to3", 0, 0);
    [plan, rcd] = place(plan, "rcd4", 1, 0);
    const done = connectGroup(plan, hlak, ["L1.2", "L2.2", "L3.2", "N.2", "PE.2"], rcd)!;
    expect(done.devices.find((d) => d.id === rcd)!.inputs).toEqual({
      L1: { from: hlak, port: "L1.2" },
      L2: { from: hlak, port: "L2.2" },
      L3: { from: hlak, port: "L3.2" },
      N: { from: hlak, port: "N.2" },
    });
    // again with another outlet set: the old connections are replaced
    const again = connectGroup(done, hlak, ["L1.3", "L2.3", "L3.3", "N.3"], rcd)!;
    expect(again.devices.find((d) => d.id === rcd)!.inputs.L1.port).toBe("L1.3");
    expect(connectGroup(plan, hlak, ["PE.1"], rcd)).toBeNull();
  });
});

describe("Pläne nach RCD-Gruppen", () => {
  function grouped() {
    const s = sample();
    let plan = updateDevice(s.plan, s.rcd, { group: "A" });
    let herd: string, x2: string, spd: string, solo: string;
    [plan, herd] = place(plan, "ls3", 0, 7);
    [plan, x2] = place(plan, "term1", 1, 1);
    plan = connect(plan, x2, "IN", { from: herd, port: "L2" });
    [plan, spd] = place(plan, "spd", 2, 0);
    plan = autoConnect(plan, spd, s.src);
    [plan, solo] = place(plan, "ls1", 3, 0);
    plan = connect(plan, solo, "IN", { from: s.src, port: "L3" });
    return { ...s, plan, herd, x2, spd, solo };
  }

  it("gliedert den Logikplan nach Gruppen", () => {
    const g = grouped();
    const lg = logicGroups(g.plan);
    expect(lg.groups.map((x) => x.name)).toEqual(["A"]);
    const root = lg.groups[0].roots[0];
    expect(root.rcd.id).toBe(g.rcd);
    expect(root.upstream).toEqual(["HAK (L1, L2, L3, N)"]);
    expect(root.paths.map((p) => p.map((n) => n.id))).toEqual([[g.a, g.term], [g.b], [g.c], [g.herd, g.x2]]);
    expect(root.paths[0][1]).toMatchObject({ via: ["L1"], symbol: "terminal" });
    expect(lg.ungrouped.map((p) => p.map((n) => n.id))).toEqual([[g.spd], [g.solo]]);
    expect(lg.depth).toBe(2);
    // without an RCD as root
    const loose = logicGroups(updateDevice(updateDevice(g.plan, g.rcd, { group: "" }), g.a, { group: "Z" }));
    expect(loose.groups[0]).toMatchObject({ name: "Z", roots: [] });
    expect(loose.groups[0].loose.map((p) => p.map((n) => n.id))).toEqual([[g.a, g.term]]);
  });

  it("bildet ein Stromlaufblatt je RCD, eines für den SPD und eines ohne RCD", () => {
    const g = grouped();
    const sheets = circuitSheets(g.plan);
    expect(sheets.map((x) => x.kind)).toEqual(["spd", "rcd", "plain"]);
    const rcd = sheets[1];
    expect(rcd).toMatchObject({ title: "RCD-Gruppe A", rcdLines: ["L1", "L2", "L3"], rcdHasN: true, upstream: ["HAK (L1, L2, L3, N)"] });
    expect(rcd.columns.map((c) => [c.first.id, c.lines, c.ends.map((e) => e?.id ?? null)])).toEqual([
      [g.a, ["L1"], [g.term]],
      [g.b, ["L2"], [null]],
      [g.c, ["L3"], [null]],
      [g.herd, ["L1", "L2", "L3"], [g.x2, null, null]],
    ]);
    expect(sheets[2].columns.map((c) => c.first.id)).toEqual([g.solo]);
    expect(sheets[0].columns[0].first.id).toBe(g.spd);
  });

  it("beendet Pfade an einem nachgelagerten RCD mit eigenem Blatt", () => {
    let plan = emptyPlan();
    plan = setBoard(plan, { fields: 1, rows: 3, te: 12 });
    let top: string, sub: string, ls: string;
    [plan, top] = place(plan, "rcd4", 0, 0);
    [plan, sub] = place(plan, "rcd2", 1, 0);
    [plan, ls] = place(plan, "ls1", 2, 0);
    plan = connect(plan, sub, "L", { from: top, port: "L2" });
    plan = connect(plan, ls, "IN", { from: sub, port: "L" });
    const sheets = circuitSheets(plan);
    expect(sheets.map((x) => x.rcd?.id)).toEqual([top, sub]);
    expect(sheets[0].columns.map((c) => [c.first.id, c.ends[0]])).toEqual([[sub, null]]);
    expect(sheets[1].columns[0].first.id).toBe(ls);
    expect(new Wiring(plan).phaseText(plan.devices.find((d) => d.id === ls)!)).toBe("L2");
  });
});

describe("Import sehr alter Stände", () => {
  it("nimmt eine 3P-Schiene nur an, wo ein mehrpoliges Einspeisegerät sitzt, und löst doppelt belegte Ausgänge", () => {
    const old = {
      fields: 1, rows: 2, te: 12, projectFeed: "Zählerschrank",
      devices: [
        { id: 1, type: "rcd4", label: "RCD 4P", tech: "", width: 4, phase: "3P", field: 0, row: 0, slot: 0 },
        { id: 2, type: "ls1", label: "A", tech: "B16", width: 1, phase: "auto", inputFrom: 1, inputPort: "L1", field: 0, row: 0, slot: 4 },
        { id: 3, type: "term1", label: "X1", tech: "", phase: "none", inputFrom: 2, inputPort: "OUT", field: 0, row: 1, slot: 0 },
        { id: 4, type: "term1", label: "X2", tech: "", phase: "auto", inputFrom: 2, inputPort: "OUT", field: 0, row: 1, xMM: 5.2 },
      ],
    };
    const plan = importLegacy(old, catalog);
    expect(plan.rails).toEqual({ "0:0": { busbar: "3P", start: "L1" } });
    expect(plan.sources).toEqual([{ id: "s1", label: "Zählerschrank" }]);
    expect(plan.devices.find((d) => d.id === "d3")!.inputs.IN).toEqual({ from: "d2", port: "OUT" });
    expect(plan.devices.find((d) => d.id === "d4")!.inputs).toEqual({}); // the MCB output was used twice
    expect(plan.devices.find((d) => d.id === "d3")).toMatchObject({ width: 5.2, x: 0 });
  });
});

