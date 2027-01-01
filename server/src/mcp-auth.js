import { DEV_USER } from "./auth.js";
import { hashApiKey } from "./api-keys.js";

/**
 * Access to the MCP endpoint with an API key created in the app, as `X-API-Key` or bearer token.
 * A key acts as its user: role, blocking and shares come from the database on every request.
 * Session cookies do not count here, so a web page cannot call the endpoint for a signed-in user.
 */
export function requireApiKey(config, db) {
  const appOrigin = config.appUrl ? new URL(config.appUrl).origin : "";

  return (req, res, next) => {
    res.set("Cache-Control", "no-store");
    // MCP clients are not web pages; a foreign Origin means a browser was tricked into calling.
    const origin = req.get("origin");
    if (origin && origin !== appOrigin) return res.status(403).json({ error: "origin not allowed" });
    if (config.authDisabled) {
      req.user = { ...DEV_USER, readOnly: false };
      return next();
    }

    const given = req.get("x-api-key")?.trim() || /^Bearer +(\S+)$/i.exec(req.get("authorization") ?? "")?.[1];
    const key = given ? db.useApiKey(hashApiKey(given)) : null;
    const user = key && db.getUser(key.user_sub);
    if (!user) return res.set("WWW-Authenticate", "Bearer").status(401).json({ error: given ? "invalid API key" : "API key missing" });
    const account = db.getAccount(user.sub);
    if (account.blocked) return res.status(403).json({ error: "This user is blocked in HV-Planer." });
    req.user = { ...user, admin: account.groupAdmin === true || account.localAdmin, readOnly: key.read_only };
    next();
  };
}
