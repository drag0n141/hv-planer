import express from "express";
import { generateApiKey } from "./api-keys.js";
import { requireAdmin, requireClientHeader } from "./auth.js";
import { newDefId, validateDef } from "./catalog.js";
import { planSchema } from "./db.js";

const MAX_NAME = 120;
const MAX_KEYS = 20;

/** Rough check of the plan payload; the domain logic stays in the frontend. */
function parsePayload(body) {
  const name = String(body?.name ?? "").trim().slice(0, MAX_NAME) || "Unbenannter Plan";
  const data = body?.data;
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.devices)) {
    return { error: "data muss ein Planobjekt mit devices-Liste sein" };
  }
  return { name, data: JSON.stringify(data), schema: planSchema(data) };
}

export function createApiRouter(db, config) {
  const r = express.Router();
  r.use(express.json({ limit: config.maxBodyBytes }));
  r.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "GET" && req.method !== "HEAD") return requireClientHeader(req, res, next);
    next();
  });

  // Remember users so they can be selected as share targets
  r.use((req, _res, next) => {
    db.upsertUser({ sub: req.user.sub, name: req.user.name, email: req.user.email, admin: req.user.groupAdmin });
    next();
  });

  const meta = (p, user) => ({
    id: p.id,
    name: p.name,
    version: p.version,
    schema: p.schema ?? 1,
    updated_at: p.updated_at,
    updated_by: p.updated_by ?? null,
    owner_name: p.owner_name ?? null,
    mine: p.owner === user.sub,
    permission: p.owner === user.sub ? "owner" : (p.share_permission ?? db.getAccess(p, user.sub)),
  });

  const RANK = { viewer: 1, editor: 2, owner: 3 };
  const NEED = { read: 1, write: 2, owner: 3 };

  /** Loads the plan and checks the permission. Other users' plans behave as if missing (404). */
  function loadPlan(req, res, need = "read") {
    const id = Number.parseInt(req.params.id, 10);
    const plan = Number.isInteger(id) ? db.getPlan(id) : null;
    const access = db.getAccess(plan, req.user.sub);
    if (!access) {
      res.status(404).json({ error: "not found" });
      return null;
    }
    if (RANK[access] < NEED[need]) {
      res.status(403).json({ error: "forbidden" });
      return null;
    }
    plan.access = access;
    return plan;
  }

  r.get("/me", (req, res) => {
    res.json({ sub: req.user.sub, name: req.user.name, email: req.user.email, admin: req.user.admin === true, group_admin: req.user.groupAdmin === true, mcp: config.mcpEnabled });
  });

  // ----- API keys for the MCP server; everyone manages their own -----
  r.use("/keys", (_req, res, next) => (config.mcpEnabled ? next() : res.status(404).json({ error: "not found" })));

  r.get("/keys", (req, res) => {
    res.json(db.listApiKeys(req.user.sub));
  });

  r.post("/keys", (req, res) => {
    const name = String(req.body?.name ?? "").trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: "Name fehlt." });
    if (typeof req.body?.read_only !== "boolean") return res.status(400).json({ error: "read_only muss true oder false sein" });
    if (db.listApiKeys(req.user.sub).length >= MAX_KEYS) return res.status(400).json({ error: `Höchstens ${MAX_KEYS} Schlüssel. Widerrufe zuerst einen alten.` });
    const { key, hash, hint } = generateApiKey();
    // The only answer that contains the key itself
    res.status(201).json({ ...db.createApiKey({ sub: req.user.sub, name, hash, hint, readOnly: req.body.read_only }), key });
  });

  r.delete("/keys/:id", (req, res) => {
    if (!db.deleteApiKey(Number.parseInt(req.params.id, 10) || 0, req.user.sub)) return res.status(404).json({ error: "not found" });
    res.json({ ok: true });
  });

  // Users selectable for shares (everyone who has signed in before, except yourself)
  r.get("/users", (req, res) => {
    res.json(db.searchUsers(req.user.sub, req.query.q));
  });

  // All formats are returned by default so existing plans can be migrated in the single interface.
  r.get("/plans", (req, res) => {
    const format = req.query.format;
    const want = format === "v2" ? 2 : format === "legacy" ? 1 : null;
    res.json(
      db
        .listPlans(req.user.sub)
        .filter((p) => want == null || (p.schema ?? 1) === want)
        .map((p) => meta(p, req.user))
    );
  });

  r.post("/plans", (req, res) => {
    const p = parsePayload(req.body);
    if (p.error) return res.status(400).json({ error: p.error });
    const created = db.createPlan({ owner: req.user.sub, ownerName: req.user.name, name: p.name, data: p.data, schema: p.schema });
    res.status(201).json(created);
  });

  r.get("/plans/:id", (req, res) => {
    const plan = loadPlan(req, res);
    if (!plan) return;
    res.json({ ...meta({ ...plan, share_permission: null }, req.user), permission: plan.access, data: JSON.parse(plan.data) });
  });

  r.put("/plans/:id", (req, res) => {
    const plan = loadPlan(req, res, "write");
    if (!plan) return;
    const p = parsePayload(req.body);
    if (p.error) return res.status(400).json({ error: p.error });
    const expected = Number(req.body?.version);
    if (!Number.isInteger(expected)) return res.status(400).json({ error: "version fehlt" });
    const result = db.updatePlan({
      id: plan.id,
      name: p.name,
      data: p.data,
      schema: p.schema,
      expectedVersion: expected,
      editorName: req.user.name,
    });
    if (result.status === "conflict") {
      return res.status(409).json({ error: "conflict", version: result.version, updated_at: result.updated_at });
    }
    if (result.status === "missing") return res.status(404).json({ error: "not found" });
    res.json({ id: plan.id, version: result.version, updated_at: result.updated_at });
  });

  r.delete("/plans/:id", (req, res) => {
    const plan = loadPlan(req, res, "owner");
    if (!plan) return;
    db.deletePlan(plan.id);
    res.json({ ok: true });
  });

  r.get("/plans/:id/history", (req, res) => {
    const plan = loadPlan(req, res, "write");
    if (!plan) return;
    res.json(db.listHistory(plan.id));
  });

  r.get("/plans/:id/history/:hid", (req, res) => {
    const plan = loadPlan(req, res, "write");
    if (!plan) return;
    const entry = db.getHistory(plan.id, Number.parseInt(req.params.hid, 10));
    if (!entry) return res.status(404).json({ error: "not found" });
    res.json({
      id: entry.id,
      version: entry.version,
      name: entry.name,
      saved_by: entry.saved_by,
      saved_at: entry.saved_at,
      data: JSON.parse(entry.data),
    });
  });

  // ----- Shares (viewer / editor), managed by the owner only -----
  r.get("/plans/:id/shares", (req, res) => {
    const plan = loadPlan(req, res, "owner");
    if (!plan) return;
    res.json(db.listShares(plan.id));
  });

  r.put("/plans/:id/shares/:sub", (req, res) => {
    const plan = loadPlan(req, res, "owner");
    if (!plan) return;
    const sub = String(req.params.sub);
    const permission = req.body?.permission;
    if (!["viewer", "editor"].includes(permission)) return res.status(400).json({ error: "permission muss viewer oder editor sein" });
    if (sub === plan.owner) return res.status(400).json({ error: "Der Besitzer hat bereits vollen Zugriff." });
    if (!db.getUser(sub)) return res.status(404).json({ error: "Benutzer unbekannt" });
    db.setShare(plan.id, sub, permission);
    res.json(db.listShares(plan.id));
  });

  // The owner revokes a share; recipients may remove themselves ("leave")
  r.delete("/plans/:id/shares/:sub", (req, res) => {
    const plan = loadPlan(req, res, "read");
    if (!plan) return;
    const sub = String(req.params.sub);
    if (plan.access !== "owner" && sub !== req.user.sub) return res.status(403).json({ error: "forbidden" });
    if (!db.removeShare(plan.id, sub)) return res.status(404).json({ error: "not found" });
    res.json({ ok: true });
  });

  // ----- Device catalog: everyone may read, only admins maintain it -----
  r.get("/catalog", (req, res) => {
    const all = db.listCatalog();
    res.json(req.user.admin === true ? all : all.filter((e) => !e.hidden));
  });

  r.post("/catalog", requireAdmin, (req, res) => {
    const v = validateDef(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    res.status(201).json(db.createCatalogEntry(newDefId(), v.def, req.body?.hidden === true));
  });

  r.put("/catalog/:id", requireAdmin, (req, res) => {
    const current = db.getCatalogEntry(String(req.params.id));
    if (!current) return res.status(404).json({ error: "not found" });
    const hidden = req.body?.hidden === true;
    // Built-in devices come from the code; only their visibility can be changed here.
    if (current.builtin) return res.json(db.setCatalogHidden(current.id, hidden));
    const v = validateDef(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    res.json(db.updateCatalogEntry(current.id, v.def, hidden));
  });

  r.delete("/catalog/:id", requireAdmin, (req, res) => {
    const current = db.getCatalogEntry(String(req.params.id));
    if (!current) return res.status(404).json({ error: "not found" });
    if (current.builtin) return res.status(400).json({ error: "Eingebaute Geräte lassen sich nur ausblenden." });
    db.deleteCatalogEntry(current.id);
    res.json({ ok: true });
  });

  // ----- User management (admins only) -----
  r.get("/admin/users", requireAdmin, (_req, res) => {
    res.json(db.listAccounts());
  });

  // Names and dates only; the plans themselves stay private to their owner.
  r.get("/admin/users/:sub/plans", requireAdmin, (req, res) => {
    const sub = String(req.params.sub);
    if (!db.getUser(sub)) return res.status(404).json({ error: "not found" });
    res.json(db.listOwnedPlans(sub));
  });

  r.patch("/admin/users/:sub", requireAdmin, (req, res) => {
    const sub = String(req.params.sub);
    const { admin, blocked } = req.body ?? {};
    const valid = (v) => v === undefined || typeof v === "boolean";
    if (!valid(admin) || !valid(blocked) || (admin === undefined && blocked === undefined)) {
      return res.status(400).json({ error: "admin oder blocked muss true oder false sein" });
    }
    if (!db.getUser(sub)) return res.status(404).json({ error: "not found" });
    // Whoever acts here stays an admin, so there is always at least one left.
    if (sub === req.user.sub) return res.status(400).json({ error: "Den eigenen Zugang kannst du nicht ändern." });
    // Otherwise someone who was only granted the role here could lock out the admins of the provider's group.
    if (db.getAccount(sub)?.groupAdmin && !req.user.groupAdmin) {
      return res.status(403).json({ error: "Administratoren aus der Gruppe können nur von Administratoren aus der Gruppe geändert werden." });
    }
    db.updateAccount(sub, { admin, blocked });
    res.json(db.listAccounts().find((u) => u.sub === sub));
  });

  // Unknown API paths: JSON instead of HTML
  r.use((_req, res) => res.status(404).json({ error: "not found" }));
  return r;
}
