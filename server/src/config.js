import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

const bool = (v, d = false) =>
  v == null || v === "" ? d : ["1", "true", "yes", "on"].includes(String(v).toLowerCase());
const num = (v, d) => {
  if (v == null || v === "") return d;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Ungültiger Zahlenwert: ${v}`);
  return n;
};
const list = (v) =>
  String(v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Reads and validates the configuration from environment variables.
 * Throws on missing required values so misconfiguration shows up immediately.
 */
export function loadConfig(env = process.env) {
  const authDisabled = bool(env.AUTH_DISABLED);

  const cfg = {
    port: num(env.PORT, 8080),
    appUrl: String(env.APP_URL || "").replace(/\/+$/, ""),
    dbPath: env.DB_PATH || path.resolve(here, "../data/hv-planer.sqlite"),
    appDir: env.APP_DIR || path.resolve(here, "../../app/dist"),
    /** Plan logic shared with the interface, needed by the MCP endpoint only. */
    domainFile: env.DOMAIN_FILE || path.resolve(here, "../../app/dist-domain/domain.js"),
    authDisabled,
    sessionSecret: env.SESSION_SECRET || "",
    sessionTtlSeconds: Math.round(num(env.SESSION_TTL_HOURS, 168) * 3600),
    historyKeep: Math.round(num(env.HISTORY_KEEP, 50)),
    historyMinIntervalMs: Math.round(num(env.HISTORY_MIN_INTERVAL_MINUTES, 10) * 60_000),
    maxBodyBytes: Math.round(num(env.MAX_BODY_MB, 5) * 1024 * 1024),
    oidc: {
      providerName: env.OIDC_PROVIDER_NAME || "OIDC Provider",
      issuer: env.OIDC_ISSUER_URL || "",
      clientId: env.OIDC_CLIENT_ID || "",
      // Without a secret: public client (PKCE only)
      clientSecret: env.OIDC_CLIENT_SECRET || "",
      scopes: env.OIDC_SCOPES || "openid email profile",
      allowHttp: bool(env.OIDC_ALLOW_HTTP),
      // Members of this group may maintain the device catalog. Empty = nobody.
      adminGroup: String(env.OIDC_ADMIN_GROUP || "").trim(),
      groupsClaim: String(env.OIDC_GROUPS_CLAIM || "groups").trim(),
    },
    mcp: {
      // Client IDs whose access tokens are accepted, i.e. that of the MCP gateway. Empty = no MCP endpoint.
      audiences: list(env.MCP_TOKEN_AUDIENCE),
    },
  };

  if (!authDisabled) {
    const missing = [];
    if (!cfg.appUrl) missing.push("APP_URL");
    if (!cfg.oidc.issuer) missing.push("OIDC_ISSUER_URL");
    if (!cfg.oidc.clientId) missing.push("OIDC_CLIENT_ID");
    if (!cfg.sessionSecret) missing.push("SESSION_SECRET");
    if (missing.length) {
      throw new Error(`Fehlende Konfiguration: ${missing.join(", ")}`);
    }
    if (cfg.sessionSecret.length < 32) {
      throw new Error("SESSION_SECRET muss mindestens 32 Zeichen lang sein.");
    }
  }
  if (cfg.appUrl) new URL(cfg.appUrl); // fail early on an invalid URL

  cfg.mcp.enabled = authDisabled || cfg.mcp.audiences.length > 0;
  // Some providers add themselves to the audience of every token, which would admit all their clients.
  const noSlash = (v) => v.replace(/\/+$/, "");
  if (cfg.mcp.audiences.some((a) => noSlash(a) === noSlash(cfg.oidc.issuer))) {
    throw new Error("MCP_TOKEN_AUDIENCE muss die Client-ID des MCP-Gateways sein, nicht der Issuer.");
  }

  cfg.secureCookies = cfg.appUrl.startsWith("https://");
  // Redirect URI that has to be registered at the identity provider
  cfg.redirectUri = cfg.appUrl ? `${cfg.appUrl}/api/auth/oidc/callback` : "";
  return cfg;
}
