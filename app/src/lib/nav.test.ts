import { describe, expect, it } from "vitest";
import { parseRoute, planOf } from "./nav";

describe("parseRoute", () => {
  it("resolves the plan list, plans and areas", () => {
    expect(parseRoute("/")).toEqual({ name: "plans" });
    expect(parseRoute("/p/12")).toEqual({ name: "plan", id: 12 });
    expect(parseRoute("/admin/")).toEqual({ name: "admin", plan: null });
  });
  it("keeps the plan when an area is opened from it", () => {
    expect(parseRoute("/p/12/admin")).toEqual({ name: "admin", plan: 12 });
    expect(parseRoute("/p/12/admin/users")).toEqual({ name: "users", plan: 12 });
    expect(parseRoute("/p/12/keys")).toEqual({ name: "keys", plan: 12 });
  });
  it("rejects unknown paths", () => {
    for (const p of ["/p", "/p/x", "/p/12/x", "/admin/x", "/x"]) expect(parseRoute(p)).toEqual({ name: "notfound" });
  });
});

describe("planOf", () => {
  it("is the same plan before and after opening an area, so the editor stays mounted", () => {
    expect(planOf(parseRoute("/p/12"))).toBe(12);
    expect(planOf(parseRoute("/p/12/admin"))).toBe(12);
    expect(planOf(parseRoute("/admin"))).toBeNull();
    expect(planOf(parseRoute("/"))).toBeNull();
  });
});
