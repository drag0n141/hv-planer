import { describe, expect, it } from "vitest";
// @ts-ignore – plain JS data file of the server
import { BUILTIN_CATALOG } from "../../../../server/src/catalog-builtin.js";
import { applyEdits, describeDevice, describePlan, type Edit } from "./agent";
import { TE, emptyPlan, type DeviceDef, type Plan } from "./types";

const catalog = BUILTIN_CATALOG as DeviceDef[];
const edit = (plan: Plan, ...edits: Edit[]) => applyEdits(plan, edits, catalog);
const add = (type: string, extra: object = {}): Edit => ({ op: "add_device", catalog_id: `builtin:${type}`, field: 1, row: 1, ...extra }) as Edit;

/** Source → RCD 4P (TE 1–4) → breaker (TE 5), terminal in row 2 behind the breaker. */
function sample() {
  return edit(
    emptyPlan("Test"),
    { op: "add_source", label: "HAK", ref: "hak" },
    add("rcd4", { ref: "rcd", group: "A" }),
    { op: "auto_connect", device: "rcd", from: "hak" },
    add("ls1", { ref: "ls", label: "Küche" }),
    add("term3", { ref: "term", row: 2 }),
    { op: "connect", device: "term", input: "L", from: "ls", output: "OUT" },
  );
}

describe("Bearbeiten über MCP", () => {
  it("baut einen Plan auf und löst Bezüge auf", () => {
    const { plan, created, added } = sample();
    expect(added).toHaveLength(4);
    const kitchen = describeDevice(plan, created.ls)!;
    expect(kitchen.position).toBe("F1 R1 · TE 5");
    expect(kitchen.feed_path.map((x) => x.id)).toEqual([created.ls, created.rcd, created.hak]);
    expect(kitchen.outputs[0].feeds[0].id).toBe(created.term);
    const d = describePlan(plan);
    expect(d.rails).toHaveLength(2);
    expect(d.devices.find((x) => x.id === created.ls)).toMatchObject({ label: "Küche", rcd_group: "A", phase: "L1" });
  });

  it("lässt den Ausgangsplan unverändert und nennt verschobene Nachbarn", () => {
    const { plan, created } = sample();
    const before = structuredClone(plan);
    const r = edit(plan, add("ls1", { te: 5 }));
    expect(plan).toEqual(before);
    expect(r.shifted).toEqual([created.ls]);
    expect(r.plan.devices.find((d) => d.id === created.ls)!.x).toBe(5 * TE);
  });

  it("lehnt ungültige Änderungen ab", () => {
    const { plan, created: c } = sample();
    const bad = (e: Edit, msg: RegExp) => expect(() => edit(plan, e), JSON.stringify(e)).toThrow(msg);
    bad(add("gibtsnicht"), /does not exist/);
    bad(add("ls1", { row: 9 }), /2 fields with 5 rows/);
    bad(add("ls1", { te: 13 }), /beyond the row/);
    bad({ op: "connect", device: c.term, input: "X", from: c.ls, output: "OUT" }, /no input "X"/);
    bad({ op: "connect", device: c.term, input: "L", from: c.ls, output: "X" }, /no output "X"/);
    bad({ op: "connect", device: c.rcd, input: "N", from: c.hak, output: "L1" }, /carries L1, but input "N"/);
    bad({ op: "connect", device: c.ls, input: "IN", from: c.hak, output: "L2" }, /needs L1/);
    bad({ op: "disconnect", device: c.ls, input: "IN" }, /busbar/);
    bad({ op: "set_board", rows: 1 }, new RegExp(c.term));
    bad({ op: "remove_source", source: c.rcd }, /does not exist/);
  });

  it("belegt einen Ausgang nicht doppelt", () => {
    const { plan, created: c } = sample();
    expect(() => edit(plan, add("term3", { row: 2, ref: "t2" }), { op: "connect", device: "t2", input: "L", from: c.ls, output: "OUT" })).toThrow(/Edit 2 .*already taken/);
    // Renewing the same connection is fine.
    expect(() => edit(plan, { op: "connect", device: c.term, input: "L", from: c.ls, output: "OUT" })).not.toThrow();
  });

  it("setzt, nennt und entfernt Symbole", () => {
    const { plan, created: c } = sample();
    const set = edit(plan, { op: "update_device", device: c.ls, icon: "mdi:stove" }).plan;
    expect(describeDevice(set, c.ls)!.icon).toBe("stove");
    expect(describePlan(set).devices.find((x) => x.id === c.ls)).toMatchObject({ icon: "stove" });
    expect(set.devices.find((d) => d.id === c.ls)!.icon!.path).toMatch(/^M/);
    expect(describeDevice(edit(set, { op: "update_device", device: c.ls, label: "Herd" }).plan, c.ls)!.icon).toBe("stove");
    expect(describeDevice(edit(set, { op: "update_device", device: c.ls, icon: null }).plan, c.ls)).not.toHaveProperty("icon");
    expect(() => edit(plan, { op: "update_device", device: c.ls, icon: "Steckdose" })).toThrow(/similar: power-socket-de/);
  });

  it("meldet nur neue Auffälligkeiten", () => {
    const { plan, created: c } = sample();
    expect(edit(plan, { op: "rename_plan", name: "Neu" }).newIssues).toEqual([]);
    const r = edit(plan, { op: "remove_device", device: c.ls });
    expect(r.newIssues.map((i) => i.deviceId)).toContain(c.term);
  });
});
