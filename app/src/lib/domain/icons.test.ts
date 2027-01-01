import library from "virtual:icon-library";
import { describe, expect, it } from "vitest";
import { COMMON_ICONS, GERMAN_TERMS, cleanIcon, findIcon, searchIcons, toDeviceIcon } from "./icons";
import { loadPlanData } from "./legacy";

const names = (query: string, n = 5) => searchIcons(library, query).slice(0, n).map((i) => i[0]);

describe("Symbolbibliothek", () => {
  it("enthält alle Symbole der Schnellauswahl und der deutschen Begriffe", () => {
    expect(Object.keys(COMMON_ICONS).filter((n) => !findIcon(library, n))).toEqual([]);
    const missing = Object.entries(GERMAN_TERMS).flatMap(([term, list]) => list.filter((n) => !library.some(([name]) => name === n || name.startsWith(`${n}-`))).map((n) => `${term}: ${n}`));
    expect(missing).toEqual([]);
  });

  it("liefert nur Zeichnungen, die beim Laden eines Plans erhalten bleiben", () => {
    expect(library.filter((i) => !cleanIcon(toDeviceIcon(i))).map((i) => i[0])).toEqual([]);
  });

  it("sucht deutsch und englisch", () => {
    expect(names("Licht")[0]).toBe("lightbulb");
    expect(names("steckd")[0]).toBe("power-socket-de");
    expect(names("Flurlicht")).toContain("lightbulb");
    expect(names("kuhlschrank")[0]).toBe("fridge");
    expect(names("washing machine")[0]).toBe("washing-machine");
    expect(names("Licht Küche").length).toBeGreaterThan(0);
    expect(names("qqqq")).toEqual([]);
    expect(names("  ")).toEqual([]);
  });

  it("verwirft ungültige Symbole beim Laden", () => {
    const icon = toDeviceIcon(findIcon(library, "stove")!);
    const device = (v: unknown) => ({ id: "d1", def: "x", field: 0, row: 0, x: 0, width: 18, icon: v });
    const load = (v: unknown) => loadPlanData({ schema: 2, devices: [device(v)] }, []).plan.devices[0].icon;
    expect(load(icon)).toEqual(icon);
    for (const bad of [null, "stove", { name: "stove" }, { name: "a b", path: "M0 0" }, { name: "stove", path: 'M0 0"/><script>' }]) expect(load(bad)).toBeUndefined();
  });
});
