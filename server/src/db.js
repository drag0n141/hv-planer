import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BUILTIN_CATALOG } from "./catalog-builtin.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS plans (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner      TEXT    NOT NULL,
  owner_name TEXT,
  name       TEXT    NOT NULL,
  data       TEXT    NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT    NOT NULL,
  updated_at TEXT    NOT NULL,
  updated_by TEXT
);
CREATE INDEX IF NOT EXISTS plans_owner ON plans(owner);

CREATE TABLE IF NOT EXISTS plan_history (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id  INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  version  INTEGER NOT NULL,
  name     TEXT    NOT NULL,
  data     TEXT    NOT NULL,
  saved_by TEXT,
  saved_at TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS plan_history_plan ON plan_history(plan_id, id);

CREATE TABLE IF NOT EXISTS users (
  sub        TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL DEFAULT '',
  last_seen  TEXT NOT NULL,
  created_at TEXT,
  group_admin INTEGER,
  local_admin INTEGER NOT NULL DEFAULT 0,
  blocked    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS revoked_sessions (
  id         TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_sub   TEXT    NOT NULL,
  name       TEXT    NOT NULL,
  hash       TEXT    NOT NULL UNIQUE,
  hint       TEXT    NOT NULL,
  read_only  INTEGER NOT NULL,
  created_at TEXT    NOT NULL,
  last_used  TEXT
);
CREATE INDEX IF NOT EXISTS api_keys_user ON api_keys(user_sub);

CREATE TABLE IF NOT EXISTS plan_shares (
  plan_id    INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  user_sub   TEXT    NOT NULL,
  permission TEXT    NOT NULL CHECK (permission IN ('viewer', 'editor')),
  created_at TEXT    NOT NULL,
  PRIMARY KEY (plan_id, user_sub)
);
CREATE INDEX IF NOT EXISTS plan_shares_user ON plan_shares(user_sub);

CREATE TABLE IF NOT EXISTS catalog (
  id         TEXT PRIMARY KEY,
  builtin    INTEGER NOT NULL DEFAULT 0,
  hidden     INTEGER NOT NULL DEFAULT 0,
  sort       INTEGER NOT NULL DEFAULT 0,
  def        TEXT    NOT NULL,
  updated_at TEXT    NOT NULL
);
`;

/** Plan format: 1 = legacy import format (V6), 2 = current schema. */
export const planSchema = (data) => (data?.schema === 2 ? 2 : 1);

/**
 * Opens (and creates if needed) the SQLite database.
 * All writes run in short, immediately locked transactions.
 */
export function openDb(dbPath, { historyKeep = 50, historyMinIntervalMs = 600_000 } = {}) {
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  // Column added later (databases from version 1.x)
  if (!db.prepare("PRAGMA table_info(plans)").all().some((c) => c.name === "schema")) {
    db.exec("ALTER TABLE plans ADD COLUMN schema INTEGER NOT NULL DEFAULT 1");
  }

  // User management added later: roles and blocking. group_admin stays NULL until the provider's
  // answer is known. Owners who have not signed in since the users table exists are added as well,
  // so the overview is complete; their last_seen is empty.
  if (!db.prepare("PRAGMA table_info(users)").all().some((c) => c.name === "blocked")) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE users ADD COLUMN created_at TEXT;
      ALTER TABLE users ADD COLUMN group_admin INTEGER;
      ALTER TABLE users ADD COLUMN local_admin INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
      INSERT OR IGNORE INTO users (sub, name, email, last_seen)
        SELECT owner, COALESCE(MAX(owner_name), owner), '', '' FROM plans GROUP BY owner;
      COMMIT;
    `);
  }

  const q = {
    insert: db.prepare(
      `INSERT INTO plans (owner, owner_name, name, data, schema, version, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ),
    get: db.prepare("SELECT * FROM plans WHERE id = ?"),
    list: db.prepare(
      `SELECT p.id, p.name, p.version, p.schema, p.owner, p.owner_name, p.updated_at, p.updated_by, s.permission AS share_permission
         FROM plans p LEFT JOIN plan_shares s ON s.plan_id = p.id AND s.user_sub = ?
        WHERE p.owner = ? OR s.user_sub IS NOT NULL
        ORDER BY p.updated_at DESC, p.id DESC`
    ),
    sharePermission: db.prepare("SELECT permission FROM plan_shares WHERE plan_id = ? AND user_sub = ?"),
    listShares: db.prepare(
      `SELECT s.user_sub AS sub, COALESCE(u.name, s.user_sub) AS name, COALESCE(u.email, '') AS email, s.permission, s.created_at
         FROM plan_shares s LEFT JOIN users u ON u.sub = s.user_sub
        WHERE s.plan_id = ? ORDER BY name COLLATE NOCASE`
    ),
    upsertShare: db.prepare(
      `INSERT INTO plan_shares (plan_id, user_sub, permission, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(plan_id, user_sub) DO UPDATE SET permission = excluded.permission`
    ),
    delShare: db.prepare("DELETE FROM plan_shares WHERE plan_id = ? AND user_sub = ?"),
    getUser: db.prepare("SELECT sub, name, email FROM users WHERE sub = ?"),
    upsertUser: db.prepare(
      `INSERT INTO users (sub, name, email, last_seen, created_at, group_admin) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub) DO UPDATE SET name = excluded.name, email = excluded.email, last_seen = excluded.last_seen,
         group_admin = COALESCE(users.group_admin, excluded.group_admin)
       WHERE users.name <> excluded.name OR users.email <> excluded.email OR users.last_seen < ? OR users.group_admin IS NULL`
    ),
    setGroupAdmin: db.prepare("UPDATE users SET group_admin = ? WHERE sub = ?"),
    getAccount: db.prepare("SELECT group_admin, local_admin, blocked FROM users WHERE sub = ?"),
    listAccounts: db.prepare(
      `SELECT u.*,
              (SELECT COUNT(*) FROM plans p WHERE p.owner = u.sub) AS plan_count,
              (SELECT COUNT(*) FROM plan_shares s WHERE s.user_sub = u.sub) AS shared_count
         FROM users u ORDER BY u.name COLLATE NOCASE, u.sub`
    ),
    listOwned: db.prepare(
      `SELECT p.id, p.name, p.schema, p.created_at, p.updated_at, p.updated_by,
              (SELECT COUNT(*) FROM plan_shares s WHERE s.plan_id = p.id) AS share_count
         FROM plans p WHERE p.owner = ? ORDER BY p.updated_at DESC, p.id DESC`
    ),
    setLocalAdmin: db.prepare("UPDATE users SET local_admin = ? WHERE sub = ?"),
    setBlocked: db.prepare("UPDATE users SET blocked = ? WHERE sub = ?"),
    revokeSession: db.prepare("INSERT OR IGNORE INTO revoked_sessions (id, expires_at) VALUES (?, ?)"),
    pruneRevoked: db.prepare("DELETE FROM revoked_sessions WHERE expires_at < ?"),
    isRevoked: db.prepare("SELECT 1 FROM revoked_sessions WHERE id = ?"),
    insertKey: db.prepare("INSERT INTO api_keys (user_sub, name, hash, hint, read_only, created_at) VALUES (?, ?, ?, ?, ?, ?)"),
    listKeys: db.prepare("SELECT id, name, hint, read_only, created_at, last_used FROM api_keys WHERE user_sub = ? ORDER BY id DESC"),
    delKey: db.prepare("DELETE FROM api_keys WHERE id = ? AND user_sub = ?"),
    getKey: db.prepare("SELECT id, user_sub, read_only, last_used FROM api_keys WHERE hash = ?"),
    touchKey: db.prepare("UPDATE api_keys SET last_used = ? WHERE id = ?"),
    searchUsers: db.prepare(
      `SELECT sub, name, email FROM users
        WHERE sub <> ? AND blocked = 0 AND (name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')
        ORDER BY name COLLATE NOCASE LIMIT 20`
    ),
    update: db.prepare(
      `UPDATE plans SET name = ?, data = ?, schema = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ?`
    ),
    del: db.prepare("DELETE FROM plans WHERE id = ?"),
    lastHistory: db.prepare("SELECT saved_at FROM plan_history WHERE plan_id = ? ORDER BY id DESC LIMIT 1"),
    addHistory: db.prepare(
      `INSERT INTO plan_history (plan_id, version, name, data, saved_by, saved_at) VALUES (?, ?, ?, ?, ?, ?)`
    ),
    pruneHistory: db.prepare(
      `DELETE FROM plan_history WHERE plan_id = ? AND id NOT IN
         (SELECT id FROM plan_history WHERE plan_id = ? ORDER BY id DESC LIMIT ?)`
    ),
    listHistory: db.prepare(
      `SELECT id, version, name, saved_by, saved_at FROM plan_history WHERE plan_id = ? ORDER BY id DESC`
    ),
    getHistory: db.prepare("SELECT * FROM plan_history WHERE id = ? AND plan_id = ?"),
    catalogAll: db.prepare("SELECT * FROM catalog ORDER BY builtin DESC, sort, id"),
    catalogGet: db.prepare("SELECT * FROM catalog WHERE id = ?"),
    catalogUpsertBuiltin: db.prepare(
      `INSERT INTO catalog (id, builtin, hidden, sort, def, updated_at) VALUES (?, 1, 0, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET builtin = 1, sort = excluded.sort, def = excluded.def,
         updated_at = CASE WHEN catalog.def = excluded.def THEN catalog.updated_at ELSE excluded.updated_at END`
    ),
    catalogInsert: db.prepare("INSERT INTO catalog (id, builtin, hidden, sort, def, updated_at) VALUES (?, 0, ?, 0, ?, ?)"),
    catalogUpdate: db.prepare("UPDATE catalog SET def = ?, hidden = ?, updated_at = ? WHERE id = ? AND builtin = 0"),
    catalogHide: db.prepare("UPDATE catalog SET hidden = ?, updated_at = ? WHERE id = ?"),
    catalogDelete: db.prepare("DELETE FROM catalog WHERE id = ? AND builtin = 0"),
  };

  const apiKey = (row) => ({ ...row, read_only: row.read_only === 1 });
  const entry = (row) => row && { ...JSON.parse(row.def), id: row.id, builtin: row.builtin === 1, hidden: row.hidden === 1 };

  function tx(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      db.exec("COMMIT");
      return r;
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
        /* transaction had already ended */
      }
      throw e;
    }
  }

  // Sync the built-in catalog: take over new and changed entries,
  // remove dropped ones. "Hidden" flags and custom devices stay untouched.
  tx(() => {
    const now = new Date().toISOString();
    const ids = new Set();
    BUILTIN_CATALOG.forEach((def, i) => {
      const { id, ...rest } = def;
      ids.add(id);
      q.catalogUpsertBuiltin.run(id, i, JSON.stringify(rest), now);
    });
    for (const row of q.catalogAll.all()) {
      if (row.builtin === 1 && !ids.has(row.id)) db.prepare("DELETE FROM catalog WHERE id = ?").run(row.id);
    }
  });

  return {
    raw: db,
    close: () => db.close(),

    // ----- Device catalog -----
    listCatalog: () => q.catalogAll.all().map(entry),
    getCatalogEntry: (id) => entry(q.catalogGet.get(id)) ?? null,
    createCatalogEntry(id, def, hidden = false) {
      q.catalogInsert.run(id, hidden ? 1 : 0, JSON.stringify(def), new Date().toISOString());
      return entry(q.catalogGet.get(id));
    },
    /** Custom devices only; built-in ones can only be hidden. */
    updateCatalogEntry(id, def, hidden) {
      q.catalogUpdate.run(JSON.stringify(def), hidden ? 1 : 0, new Date().toISOString(), id);
      return entry(q.catalogGet.get(id));
    },
    setCatalogHidden(id, hidden) {
      q.catalogHide.run(hidden ? 1 : 0, new Date().toISOString(), id);
      return entry(q.catalogGet.get(id));
    },
    deleteCatalogEntry: (id) => q.catalogDelete.run(id).changes > 0,

    createPlan({ owner, ownerName, name, data, schema = 2 }) {
      const now = new Date().toISOString();
      const r = q.insert.run(owner, ownerName ?? null, name, data, schema, now, now, ownerName ?? null);
      return { id: Number(r.lastInsertRowid), version: 1, updated_at: now };
    },

    getPlan: (id) => q.get.get(id) ?? null,

    /** Own plans plus plans shared with the user. */
    listPlans: (sub) => q.list.all(sub, sub),

    /** 'owner' | 'editor' | 'viewer' | null */
    getAccess(plan, sub) {
      if (!plan) return null;
      if (plan.owner === sub) return "owner";
      return q.sharePermission.get(plan.id, sub)?.permission ?? null;
    },

    /** Remembers signed-in users so plans can be shared with them. */
    upsertUser({ sub, name, email, admin }) {
      const now = new Date();
      const staleBefore = new Date(now.getTime() - 3600_000).toISOString(); // write at most once per hour
      q.upsertUser.run(sub, name, email ?? "", now.toISOString(), now.toISOString(), admin === true ? 1 : 0, staleBefore);
    },

    /** Records a completed sign-in; only here does a changed group membership take effect. */
    recordLogin(user) {
      tx(() => {
        this.upsertUser(user);
        q.setGroupAdmin.run(user.admin === true ? 1 : 0, user.sub);
      });
    },

    /** Role and blocking state, or null for a user not seen yet. */
    getAccount(sub) {
      const row = q.getAccount.get(sub);
      if (!row) return null;
      return {
        // null: signed in before roles were stored, the session still knows the answer
        groupAdmin: row.group_admin == null ? null : row.group_admin === 1,
        localAdmin: row.local_admin === 1,
        blocked: row.blocked === 1,
      };
    },

    /** Signed-out sessions; kept only until they would have expired anyway (seconds since 1970). */
    revokeSession(id, expiresAt) {
      tx(() => {
        q.pruneRevoked.run(Math.floor(Date.now() / 1000));
        q.revokeSession.run(id, Math.ceil(expiresAt));
      });
    },
    isSessionRevoked: (id) => q.isRevoked.get(id) !== undefined,

    // ----- API keys -----
    listApiKeys: (sub) => q.listKeys.all(sub).map(apiKey),
    createApiKey({ sub, name, hash, hint, readOnly }) {
      const id = Number(q.insertKey.run(sub, name, hash, hint, readOnly ? 1 : 0, new Date().toISOString()).lastInsertRowid);
      return this.listApiKeys(sub).find((k) => k.id === id);
    },
    deleteApiKey: (id, sub) => q.delKey.run(id, sub).changes > 0,
    /** Finds a key by its hash and notes the use, at most once a minute. */
    useApiKey(hash) {
      const row = q.getKey.get(hash);
      if (!row) return null;
      const now = new Date();
      if (!row.last_used || now - Date.parse(row.last_used) >= 60_000) q.touchKey.run(now.toISOString(), row.id);
      return apiKey(row);
    },

    /** All known users for the admin overview. */
    listAccounts: () =>
      q.listAccounts.all().map((u) => ({
        sub: u.sub,
        name: u.name,
        email: u.email,
        created_at: u.created_at ?? null,
        last_seen: u.last_seen || null,
        group_admin: u.group_admin === 1,
        local_admin: u.local_admin === 1,
        admin: u.group_admin === 1 || u.local_admin === 1,
        blocked: u.blocked === 1,
        plan_count: u.plan_count,
        shared_count: u.shared_count,
      })),

    /** Plans owned by a user, without their content. */
    listOwnedPlans: (sub) => q.listOwned.all(sub),

    updateAccount(sub, { admin, blocked }) {
      tx(() => {
        if (admin !== undefined) q.setLocalAdmin.run(admin ? 1 : 0, sub);
        if (blocked !== undefined) q.setBlocked.run(blocked ? 1 : 0, sub);
      });
    },

    getUser: (sub) => q.getUser.get(sub) ?? null,

    searchUsers(exceptSub, term = "") {
      const esc = String(term).trim().replace(/[\\%_]/g, (c) => "\\" + c);
      const like = `%${esc}%`;
      return q.searchUsers.all(exceptSub, like, like);
    },

    listShares: (planId) => q.listShares.all(planId),
    setShare: (planId, sub, permission) => q.upsertShare.run(planId, sub, permission, new Date().toISOString()),
    removeShare: (planId, sub) => q.delShare.run(planId, sub).changes > 0,

    /**
     * Saves with optimistic locking. Returns
     *  - {status:"ok", version, updated_at}
     *  - {status:"conflict", version, updated_at}
     *  - {status:"missing"}
     * The PREVIOUS state goes into the history, but at most every
     * historyMinIntervalMs so autosave does not flood the history. With keepPrevious
     * the state left by someone else is always kept, however recent it is.
     */
    updatePlan({ id, name, data, schema = 2, expectedVersion, editorName, keepPrevious = false }) {
      return tx(() => {
        const row = q.get.get(id);
        if (!row) return { status: "missing" };
        if (row.version !== expectedVersion) {
          return { status: "conflict", version: row.version, updated_at: row.updated_at };
        }
        if (row.data === data && row.name === name) {
          return { status: "ok", version: row.version, updated_at: row.updated_at };
        }
        const now = new Date().toISOString();
        const last = q.lastHistory.get(id);
        const ref = Date.parse(last ? last.saved_at : row.created_at);
        if (Date.now() - ref >= historyMinIntervalMs || (keepPrevious && row.updated_by !== editorName)) {
          q.addHistory.run(id, row.version, row.name, row.data, row.updated_by ?? null, row.updated_at);
          q.pruneHistory.run(id, id, historyKeep);
        }
        q.update.run(name, data, schema, now, editorName ?? null, id);
        return { status: "ok", version: row.version + 1, updated_at: now };
      });
    },

    deletePlan: (id) => q.del.run(id).changes > 0,

    listHistory: (id) => q.listHistory.all(id),
    getHistory: (planId, historyId) => q.getHistory.get(historyId, planId) ?? null,
  };
}
