import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { loadConfig } from "../src/config.js";
import { client, samplePlan, sessionCookie, startApp } from "./helpers.js";

/** Needs the bundled plan logic: cd app && npm run build:domain */
describe("MCP-Endpunkt", () => {
  const GATEWAY = "mcp-gateway";
  let idp, issuer, keys, foreign, app;

  const token = (sub, { aud = [GATEWAY, issuer], iss = issuer, key = keys.privateKey, exp = "5m" } = {}) =>
    new SignJWT({ client_id: GATEWAY }).setProtectedHeader({ alg: "RS256", kid: "k1", typ: "at+jwt" }).setSubject(sub).setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(key);

  const post = (headers = {}, base = app.base) =>
    fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
  const bearer = (t) => ({ Authorization: `Bearer ${t}` });

  /** Calls tools like a real client; returns the parsed answer or throws the tool's message. */
  async function connect(sub) {
    const mcp = new Client({ name: "test", version: "1" });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), { requestInit: { headers: bearer(await token(sub)) } }));
    const call = async (name, args = {}) => {
      const r = await mcp.callTool({ name, arguments: args });
      if (r.isError) throw new Error(r.content[0].text);
      return JSON.parse(r.content[0].text);
    };
    return { mcp, call };
  }

  const signIn = (sub) => app.db.recordLogin({ sub, name: `Nutzer ${sub}`, email: "", admin: false });

  before(async () => {
    keys = await generateKeyPair("RS256");
    foreign = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    idp = http.createServer((req, res) => {
      const body = req.url.startsWith("/.well-known")
        ? { issuer, jwks_uri: `${issuer}/jwks`, authorization_endpoint: `${issuer}/a`, token_endpoint: `${issuer}/t`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"] }
        : { keys: [jwk] };
      res.setHeader("Content-Type", "application/json").end(JSON.stringify(body));
    });
    await new Promise((r) => idp.listen(0, "127.0.0.1", r));
    issuer = `http://127.0.0.1:${idp.address().port}`;
    // The usual history interval, to see that MCP edits are recorded regardless of it
    app = await startApp({ OIDC_ISSUER_URL: issuer, OIDC_ALLOW_HTTP: "true", MCP_TOKEN_AUDIENCE: GATEWAY, HISTORY_MIN_INTERVAL_MINUTES: "10" });
    for (const sub of ["anna", "ben", "carl", "gesperrt"]) signIn(sub);
    app.db.updateAccount("gesperrt", { blocked: true });
  });
  after(async () => {
    await app.close();
    idp.closeAllConnections();
    await new Promise((r) => idp.close(r));
  });

  test("ist ohne MCP_TOKEN_AUDIENCE abgeschaltet", async () => {
    const off = await startApp();
    assert.equal((await post(bearer(await token("anna")), off.base)).status, 401);
    assert.equal(off.config.mcp.enabled, false);
    await off.close();
  });

  test("lehnt den Issuer als Audience ab", () => {
    const env = { APP_URL: "http://a", OIDC_ISSUER_URL: "https://idp.example/", OIDC_CLIENT_ID: "x", SESSION_SECRET: "s".repeat(32) };
    assert.throws(() => loadConfig({ ...env, MCP_TOKEN_AUDIENCE: "gw,https://idp.example" }), /nicht der Issuer/);
  });

  test("verlangt ein gültiges Token für das Gateway", async () => {
    assert.equal((await post()).status, 401);
    assert.equal((await post({ Cookie: sessionCookie("anna") })).status, 401, "Sitzungs-Cookie zählt nicht");
    assert.equal((await post(bearer("quatsch"))).status, 401);
    assert.equal((await post(bearer(await token("anna", { aud: ["andere-app", issuer] })))).status, 401, "Token einer anderen App");
    assert.equal((await post(bearer(await token("anna", { iss: "http://evil" })))).status, 401);
    assert.equal((await post(bearer(await token("anna", { key: foreign.privateKey })))).status, 401, "fremder Schlüssel");
    assert.equal((await post(bearer(await token("anna", { exp: "-5m" })))).status, 401, "abgelaufen");
    assert.equal((await post(bearer(await token("anna")))).status, 200);
  });

  test("lässt nur bekannte, nicht gesperrte Nutzer zu", async () => {
    assert.equal((await post(bearer(await token("niemand")))).status, 403);
    assert.equal((await post(bearer(await token("gesperrt")))).status, 403);
    assert.equal((await post({ ...bearer(await token("anna")), Origin: "http://evil.example" })).status, 403);
  });

  test("meldet einen nicht erreichbaren Provider als 503", async () => {
    const down = await startApp({ OIDC_ISSUER_URL: "http://127.0.0.1:1", OIDC_ALLOW_HTTP: "true", MCP_TOKEN_AUDIENCE: GATEWAY });
    assert.equal((await post(bearer(await token("anna")), down.base)).status, 503);
    await down.close();
  });

  test("Plan anlegen, bearbeiten und auslesen", async () => {
    const { mcp, call } = await connect("anna");
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes("edit_plan") && !names.some((n) => n.includes("delete")));

    const rcd = (await call("list_catalog", { query: "RCD 4P" }))[0];
    const { plan_id, version } = await call("create_plan", { name: "Haus" });
    const edits = [
      { op: "add_source", label: "HAK", ref: "hak" },
      { op: "add_device", catalog_id: rcd.catalog_id, field: 1, row: 1, group: "A", ref: "rcd" },
      { op: "auto_connect", device: "rcd", from: "hak" },
      { op: "add_device", catalog_id: "builtin:ls1", field: 1, row: 1, label: "Küche", tech: "B16 A" },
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
    const api = client(app.base, sessionCookie("anna", "Anna"));
    const { json: created } = await api("POST", "/api/plans", { name: "Geteilt", data: { schema: 2, name: "Geteilt", devices: [] } });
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
    assert.deepEqual((await api("GET", `/api/plans/${plan_id}/history`)).json.map((h) => h.name), ["Geteilt"]);
    assert.equal((await api("PUT", `/api/plans/${plan_id}`, { name: "D", version: 1, data: { schema: 2, devices: [] } })).status, 409);

    const old = (await api("POST", "/api/plans", { name: "Alt", data: samplePlan() })).json.id;
    const anna = await connect("anna");
    assert.equal((await anna.call("get_plan", { plan_id: old })).read_only, true);
    await assert.rejects(anna.call("edit_plan", { ...edit(1, "x"), plan_id: old }), /old format/);
  });
});
