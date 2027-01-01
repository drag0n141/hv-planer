import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { client, samplePlan, sessionCookie, startApp } from "./helpers.js";

/** Needs the bundled plan logic: cd app && npm run build:domain */
describe("MCP-Endpunkt", () => {
  let app;

  const post = (headers = {}) =>
    fetch(`${app.base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });

  /** The app as the signed-in user sees it. */
  const api = (sub) => client(app.base, sessionCookie(sub, `Nutzer ${sub}`));
  async function createKey(sub, read_only = false) {
    const r = await api(sub)("POST", "/api/keys", { name: "Test", read_only });
    assert.equal(r.status, 201);
    return r.json;
  }

  /** Calls tools like a real client; returns the parsed answer or throws the tool's message. */
  async function connect(sub, { readOnly = false } = {}) {
    const mcp = new Client({ name: "test", version: "1" });
    const { key } = await createKey(sub, readOnly);
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), { requestInit: { headers: { "X-API-Key": key } } }));
    const call = async (name, args = {}) => {
      const r = await mcp.callTool({ name, arguments: args });
      if (r.isError) throw new Error(r.content[0].text);
      return JSON.parse(r.content[0].text);
    };
    const names = async () => (await mcp.listTools()).tools.map((t) => t.name);
    return { mcp, call, names };
  }

  before(async () => {
    // The usual history interval, to see that MCP edits are recorded regardless of it
    app = await startApp({ MCP_ENABLED: "true", HISTORY_MIN_INTERVAL_MINUTES: "10" });
    for (const sub of ["anna", "ben", "chef"]) app.db.recordLogin({ sub, name: `Nutzer ${sub}`, email: "", admin: sub === "chef" });
  });
  after(() => app.close());

  test("ist abgeschaltet, solange es nicht ausdrücklich aktiviert ist", async () => {
    for (const env of [{}, { MCP_ENABLED: "false" }, { AUTH_DISABLED: "true" }]) {
      const off = await startApp(env);
      const call = client(off.base, sessionCookie("anna"));
      assert.equal((await call("POST", "/mcp", {})).status, 404);
      assert.equal((await call("GET", "/mcp")).status, 404);
      assert.equal((await call("GET", "/api/keys")).status, 404);
      assert.equal((await call("POST", "/api/keys", { name: "x", read_only: true })).status, 404);
      assert.equal((await call("GET", "/api/me")).json.mcp, false);
      await off.close();
    }
    assert.equal((await api("anna")("GET", "/api/me")).json.mcp, true);
  });

  test("verlangt einen gültigen Schlüssel", async () => {
    const { key } = await createKey("anna");
    assert.equal((await post()).status, 401);
    assert.equal((await post({ Cookie: sessionCookie("anna") })).status, 401, "Sitzungs-Cookie zählt nicht");
    assert.equal((await post({ "X-API-Key": "hvp_falsch" })).status, 401);
    assert.equal((await post({ "X-API-Key": key })).status, 200);
    assert.equal((await post({ Authorization: `Bearer ${key}` })).status, 200);
    assert.equal((await post({ "X-API-Key": key, Origin: "http://evil.example" })).status, 403);
    assert.equal((await client(app.base)("GET", "/api/plans", undefined, { "X-API-Key": key, Authorization: `Bearer ${key}` })).status, 401, "gilt nur für MCP");
  });

  test("Schlüssel verwalten: nur eigene, nur einmal sichtbar, sofort widerrufen", async () => {
    const created = await createKey("ben", true);
    const [listed] = (await api("ben")("GET", "/api/keys")).json;
    assert.deepEqual([listed.name, listed.read_only, listed.last_used], ["Test", true, null]);
    assert.ok(!JSON.stringify(listed).includes(created.key) && !("hash" in listed));
    assert.ok(!app.db.raw.prepare("SELECT * FROM api_keys").all().some((r) => Object.values(r).includes(created.key)));
    assert.equal((await post({ "X-API-Key": created.key })).status, 200);
    assert.ok((await api("ben")("GET", "/api/keys")).json[0].last_used);
    assert.equal((await api("anna")("DELETE", `/api/keys/${created.id}`)).status, 404);
    assert.equal((await api("ben")("DELETE", `/api/keys/${created.id}`)).status, 200);
    assert.equal((await post({ "X-API-Key": created.key })).status, 401);
    assert.equal((await api("ben")("POST", "/api/keys", { name: " ", read_only: true })).status, 400);
    assert.equal((await api("ben")("POST", "/api/keys", { name: "x" })).status, 400);
  });

  test("gesperrte Nutzer verlieren den Zugriff sofort", async () => {
    const { key } = await createKey("ben");
    app.db.updateAccount("ben", { blocked: true });
    assert.equal((await post({ "X-API-Key": key })).status, 403);
    app.db.updateAccount("ben", { blocked: false });
    assert.equal((await post({ "X-API-Key": key })).status, 200);
  });

  test("Schlüssel nur zum Lesen bieten keine Werkzeuge zum Schreiben an", async () => {
    const { names, call } = await connect("chef", { readOnly: true });
    assert.deepEqual((await names()).filter((n) => /create|edit|update|delete/.test(n)), []);
    await assert.rejects(call("create_plan", { name: "x" }));
  });

  test("Katalog pflegen dürfen nur Administratoren", async () => {
    const anna = await connect("anna");
    assert.deepEqual((await anna.names()).filter((n) => /(create|update|delete)_catalog/.test(n)), []);

    const { call } = await connect("chef");
    const def = {
      label: "Dimmer",
      category: "Steuerung",
      role: "switch",
      width: { unit: "te", value: 2 },
      inputs: [{ id: "L", kind: "L" }],
      outputs: [{ id: "OUT", kind: "L", from: "L", max: 1 }],
    };
    const { id: catalog_id } = await call("create_catalog_device", def);
    assert.equal((await anna.call("list_catalog", { query: "dimmer" }))[0].catalog_id, catalog_id);
    await assert.rejects(call("create_catalog_device", { ...def, outputs: [{ id: "OUT", kind: "L", from: "X", max: 1 }] }), /unbekannten Eingang/);

    const changed = await call("update_catalog_device", { catalog_id, tech: "300 W", hidden: true });
    assert.deepEqual([changed.label, changed.tech, changed.inputs.length, changed.hidden], ["Dimmer", "300 W", 1, true]);
    assert.deepEqual(await anna.call("list_catalog", { query: "dimmer" }), []);
    await assert.rejects(anna.call("get_catalog_device", { catalog_id }), /does not exist/);
    assert.equal((await call("list_catalog", { query: "dimmer" }))[0].hidden, true);

    await assert.rejects(call("update_catalog_device", { catalog_id: "builtin:ls1", label: "x" }), /only be hidden/);
    await assert.rejects(call("delete_catalog_device", { catalog_id: "builtin:ls1" }), /only be hidden/);
    assert.equal((await call("update_catalog_device", { catalog_id: "builtin:ls1", hidden: true })).hidden, true);
    await call("update_catalog_device", { catalog_id: "builtin:ls1", hidden: false });
    await call("delete_catalog_device", { catalog_id });
    assert.equal(app.db.getCatalogEntry(catalog_id), null);

    // The right is checked on every request, not when the key was made.
    app.db.updateAccount("anna", { admin: true });
    assert.ok((await anna.names()).includes("create_catalog_device"));
    app.db.updateAccount("anna", { admin: false });
  });

  test("Plan anlegen, bearbeiten und auslesen", async () => {
    const { mcp, call, names } = await connect("anna");
    assert.ok((await names()).includes("edit_plan") && !(await names()).some((n) => n.includes("delete")));

    const rcd = (await call("list_catalog", { query: "RCD 4P" }))[0];
    const { plan_id, version } = await call("create_plan", { name: "Haus" });
    const edits = [
      { op: "add_source", label: "HAK", ref: "hak" },
      { op: "add_device", catalog_id: rcd.catalog_id, field: 1, row: 1, group: "A", ref: "rcd" },
      { op: "auto_connect", device: "rcd", from: "hak" },
      { op: "add_device", catalog_id: "builtin:ls1", field: 1, row: 1, label: "Küche", tech: "B16 A", icon: "stove" },
    ];
    const dry = await call("edit_plan", { plan_id, version, edits, dry_run: true });
    assert.equal(dry.saved, false);
    assert.equal((await call("get_plan", { plan_id })).devices.length, 0);

    const r = await call("edit_plan", { plan_id, version, edits });
    assert.equal(r.version, version + 1);
    const plan = await call("get_plan", { plan_id });
    const kitchen = plan.devices.find((d) => d.label === "Küche");
    assert.equal(kitchen.position, "F1 R1 · TE 5");
    assert.equal(kitchen.rcd_group, "A");
    assert.equal(kitchen.icon, "stove");
    assert.deepEqual((await call("get_device", { plan_id, device_id: kitchen.id })).device.feed_path.map((x) => x.id), [kitchen.id, r.created.rcd, r.created.hak]);
    assert.equal((await call("list_circuits", { plan_id })).circuits.length, 1);
    assert.equal((await call("get_bill_of_materials", { plan_id })).items.length, 2);
    assert.ok(Array.isArray((await call("check_plan", { plan_id })).issues));
    assert.equal((await call("list_plans"))[0].updated_by, "Nutzer anna (MCP)");

    await assert.rejects(call("edit_plan", { plan_id, version, edits: [{ op: "rename_plan", name: "x" }] }), /changed in the meantime/);
    await assert.rejects(call("edit_plan", { plan_id, version: r.version, edits: [{ op: "rename_plan", name: "x" }, { op: "remove_device", device: "d99" }] }), /Edit 2 .*d99/);
    await assert.rejects(call("edit_plan", { plan_id, version: r.version, edits: [{ op: "rename_plan", name: "x", typo: 1 }] }));
    assert.equal(app.db.getPlan(plan_id).name, "Haus");
    await mcp.close();
  });

  test("Rechte und Versionsverlauf wie in der App", async () => {
    const app1 = api("anna");
    const { json: created } = await app1("POST", "/api/plans", { name: "Geteilt", data: { schema: 2, name: "Geteilt", devices: [] } });
    const plan_id = created.id;
    const edit = (version, name) => ({ plan_id, version, edits: [{ op: "rename_plan", name }] });
    const { call } = await connect("ben");
    await assert.rejects(call("get_plan", { plan_id }), /does not exist/);
    app.db.setShare(plan_id, "ben", "viewer");
    assert.equal((await call("get_plan", { plan_id })).read_only, true);
    await assert.rejects(call("edit_plan", edit(1, "B")), /viewing only/);
    app.db.setShare(plan_id, "ben", "editor");
    await call("edit_plan", edit(1, "B"));
    await call("edit_plan", edit(2, "C"));
    // The state before the first MCP edit is kept although the plan is seconds old.
    assert.deepEqual((await app1("GET", `/api/plans/${plan_id}/history`)).json.map((h) => h.name), ["Geteilt"]);
    assert.equal((await app1("PUT", `/api/plans/${plan_id}`, { name: "D", version: 1, data: { schema: 2, devices: [] } })).status, 409);

    const old = (await app1("POST", "/api/plans", { name: "Alt", data: samplePlan() })).json.id;
    const anna = await connect("anna");
    assert.equal((await anna.call("get_plan", { plan_id: old })).read_only, true);
    await assert.rejects(anna.call("edit_plan", { ...edit(1, "x"), plan_id: old }), /old format/);
  });
});
