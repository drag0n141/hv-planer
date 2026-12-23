import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { openDb } from "../src/db.js";
import { client, samplePlan, sessionCookie, startApp } from "./helpers.js";

describe("Benutzerverwaltung", () => {
  let ctx, chef, alice, bob;
  const row = async (sub) => (await chef("GET", "/api/admin/users")).json.find((u) => u.sub === sub);
  before(async () => {
    ctx = await startApp();
    chef = client(ctx.base, sessionCookie("chef", "Chef", { admin: true }));
    alice = client(ctx.base, sessionCookie("alice", "Alice"));
    bob = client(ctx.base, sessionCookie("bob", "Bob"));
    for (const c of [chef, alice, bob]) await c("GET", "/api/me");
    const { id } = (await alice("POST", "/api/plans", { name: "Haus", data: samplePlan() })).json;
    await alice("PUT", `/api/plans/${id}/shares/bob`, { permission: "viewer" });
  });
  after(() => ctx.close());

  test("nur Admins haben Zugriff", async () => {
    assert.equal((await alice("GET", "/api/admin/users")).status, 403);
    assert.equal((await alice("GET", "/api/admin/users/bob/plans")).status, 403);
    assert.equal((await alice("PATCH", "/api/admin/users/alice", { admin: true })).status, 403);
  });

  test("Übersicht mit Rolle, Zählern und Planliste ohne Inhalt", async () => {
    const all = (await chef("GET", "/api/admin/users")).json;
    assert.deepEqual(all.map((u) => u.name), ["Alice", "Bob", "Chef"]);
    assert.deepEqual([all[0].plan_count, all[0].shared_count, all[1].plan_count, all[1].shared_count], [1, 0, 0, 1]);
    assert.deepEqual([all[2].admin, all[2].group_admin, all[2].local_admin], [true, true, false]);
    assert.ok(all[0].last_seen && all[0].created_at);
    const plans = (await chef("GET", "/api/admin/users/alice/plans")).json;
    assert.equal(plans[0].name, "Haus");
    assert.equal(plans[0].share_count, 1);
    assert.equal("data" in plans[0], false);
    assert.equal((await chef("GET", `/api/plans/${plans[0].id}`)).status, 404); // Admins lesen keine fremden Pläne
  });

  test("Adminrechte wirken sofort und lassen sich wieder entziehen", async () => {
    assert.equal((await chef("PATCH", "/api/admin/users/bob", { admin: true })).json.admin, true);
    assert.equal((await bob("GET", "/api/me")).json.admin, true);
    assert.equal((await bob("GET", "/api/admin/users")).status, 200);
    assert.equal((await row("bob")).group_admin, false);
    await chef("PATCH", "/api/admin/users/bob", { admin: false });
    assert.equal((await bob("GET", "/api/admin/users")).status, 403);
  });

  test("Sperren wirkt in offenen Sitzungen, Pläne bleiben erhalten", async () => {
    assert.equal((await chef("PATCH", "/api/admin/users/alice", { blocked: true })).json.blocked, true);
    const api = await alice("GET", "/api/plans");
    assert.equal(api.status, 403);
    assert.match(api.json.error, /gesperrt/);
    const page = await alice("GET", "/");
    assert.equal(page.status, 302);
    assert.match(page.res.headers.get("location"), /^\/login\?error=blocked$/);
    assert.deepEqual((await bob("GET", "/api/users?q=alice")).json, []);
    assert.equal((await bob("GET", "/api/plans")).json.length, 1);
    await chef("PATCH", "/api/admin/users/alice", { blocked: false });
    assert.equal((await alice("GET", "/api/plans")).json.length, 1);
  });

  test("in der App ernannte Admins können Admins aus der Gruppe nicht ändern", async () => {
    await chef("PATCH", "/api/admin/users/bob", { admin: true });
    assert.equal((await bob("PATCH", "/api/admin/users/chef", { blocked: true })).status, 403);
    assert.equal((await row("chef")).blocked, false);
    assert.equal((await bob("PATCH", "/api/admin/users/alice", { blocked: true })).status, 200);
    await bob("PATCH", "/api/admin/users/alice", { blocked: false });
    await chef("PATCH", "/api/admin/users/bob", { admin: false });
  });

  test("eigener Zugang, unbekannte Nutzer und ungültige Eingaben", async () => {
    assert.equal((await chef("PATCH", "/api/admin/users/chef", { blocked: true })).status, 400);
    assert.equal((await chef("PATCH", "/api/admin/users/niemand", { blocked: true })).status, 404);
    assert.equal((await chef("GET", "/api/admin/users/niemand/plans")).status, 404);
    assert.equal((await chef("PATCH", "/api/admin/users/bob", {})).status, 400);
    assert.equal((await chef("PATCH", "/api/admin/users/bob", { blocked: "ja" })).status, 400);
    assert.equal((await row("chef")).blocked, false);
  });
});

test("bestehende Datenbank: Spalten und Planbesitzer werden ergänzt", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hv-db-")), "old.sqlite");
  let db = openDb(file);
  for (const c of ["created_at", "group_admin", "local_admin", "blocked"]) db.raw.exec(`ALTER TABLE users DROP COLUMN ${c}`);
  db.raw.exec("INSERT INTO users (sub, name, email, last_seen) VALUES ('a', 'Anna', 'a@example.com', '2026-01-01')");
  db.createPlan({ owner: "a", ownerName: "Anna alt", name: "P1", data: "{}" });
  db.createPlan({ owner: "b", ownerName: "Bert", name: "P2", data: "{}" });
  db.close();
  db = openDb(file);
  const [a, b] = db.listAccounts();
  assert.deepEqual([a.name, a.last_seen, a.blocked, a.admin], ["Anna", "2026-01-01", false, false]);
  assert.deepEqual([b.name, b.last_seen, b.plan_count], ["Bert", null, 1]);
  // Rolle aus einer bereits offenen Sitzung wird übernommen
  assert.equal(db.getAccount("a").groupAdmin, null);
  db.upsertUser({ sub: "a", name: "Anna", email: "a@example.com", admin: true });
  assert.equal(db.getAccount("a").groupAdmin, true);
  db.close();
});
