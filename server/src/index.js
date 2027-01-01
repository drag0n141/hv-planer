import express from "express";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createApiRouter } from "./api.js";
import { setupAuth } from "./auth.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { requireApiKey } from "./mcp-auth.js";
import { createMcpEndpoint } from "./mcp.js";

/** Everything comes from this server. Inline styles are needed for bound CSS variables; the login page sets its own policy. */
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** Builds the Express app. Separate from start() so tests can use it directly. */
export function createApp(config, log = console) {
  const db = openDb(config.dbPath, {
    historyKeep: config.historyKeep,
    historyMinIntervalMs: config.historyMinIntervalMs,
  });
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": CSP,
    });
    next();
  });

  // Reachable without login: health check for Kubernetes
  app.get("/healthz", (_req, res) => {
    try {
      db.raw.prepare("SELECT 1").get();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  const { requireAuth } = setupAuth(app, config, db, log);

  // Has its own check: API keys instead of the session cookie
  if (config.mcpEnabled) app.all("/mcp", requireApiKey(config, db), createMcpEndpoint(db, config, log));
  else app.all("/mcp", (_req, res) => res.status(404).json({ error: "MCP server is disabled" }));

  // Everything else requires a session
  app.use(requireAuth);
  app.use("/api", createApiRouter(db, config));

  const appIndex = path.join(config.appDir, "index.html");
  app.get(/^\/v2(\/.*)?$/, (req, res) => {
    // Exactly one leading slash: "//host" would lead to a foreign site.
    const target = `/${req.path.slice(3).replace(/^[/\\]+/, "")}`;
    res.redirect(308, target + req.url.slice(req.path.length));
  });
  app.use(
    express.static(config.appDir, {
      index: false,
      redirect: false,
      setHeaders(res, file) {
        res.set("Cache-Control", file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache");
      },
    })
  );
  app.get(/^(?!\/api(?:\/|$)).*/, (req, res) => {
    if (req.path.startsWith("/assets/")) return res.status(404).type("text/plain").send("Not found");
    if (!fs.existsSync(appIndex)) {
      return res.status(503).type("text/plain").send("Die neue Oberfläche ist nicht gebaut (cd app && npm run build).");
    }
    res.set("Cache-Control", "no-cache").sendFile(appIndex);
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) log.error?.("Fehler:", err.stack || err.message);
    if (req.path.startsWith("/api/")) {
      return res.status(status).json({ error: status === 413 ? "payload too large" : status >= 500 ? "internal error" : err.message });
    }
    res.status(status).type("text/plain").send(status >= 500 ? "Interner Fehler" : err.message);
  });

  return { app, db };
}

export function start(env = process.env) {
  const config = loadConfig(env);
  const { app, db } = createApp(config);

  if (config.authDisabled) {
    console.warn("WARNUNG: AUTH_DISABLED=true – keine Anmeldung! Nur für lokale Entwicklung verwenden.");
  }

  const server = app.listen(config.port, () => {
    console.log(`HV-Planer-Server läuft auf Port ${config.port} (App: ${path.resolve(config.appDir)}, DB: ${config.dbPath}, MCP: ${config.mcpEnabled ? "an" : "aus"})`);
  });
  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    start();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
