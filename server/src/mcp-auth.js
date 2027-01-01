import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { DEV_USER } from "./auth.js";

/** Failures to reach the provider, as opposed to a token it did not issue. */
const isProviderFailure = (e) => !(e instanceof errors.JOSEError) || ["ERR_JOSE_GENERIC", "ERR_JWKS_TIMEOUT", "ERR_JWKS_INVALID"].includes(e.code);

/**
 * Checks the access token of the identity provider that the MCP gateway passes on for its user.
 *
 * The signature alone is not enough: the provider signs tokens for all its clients, and each of
 * those could otherwise act here in the name of its users. So the token must be issued for one of
 * the configured audiences. The user must have signed in to the app before, because only that
 * proves the provider lets them use it; role, blocking and shares come from the database.
 */
export function requireMcpUser(config, db, getConfiguration, log = console) {
  let keys = null;
  async function verify(token) {
    const meta = (await getConfiguration()).serverMetadata();
    if (!meta.jwks_uri) throw new Error("Der OIDC-Provider nennt keine jwks_uri.");
    keys ??= createRemoteJWKSet(new URL(meta.jwks_uri));
    const { payload } = await jwtVerify(token, keys, {
      issuer: meta.issuer,
      audience: config.mcp.audiences,
      requiredClaims: ["sub", "exp"],
      clockTolerance: 10,
    });
    return payload.sub;
  }

  const appOrigin = config.appUrl ? new URL(config.appUrl).origin : "";

  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    // MCP clients are not web pages; a foreign Origin means a browser was tricked into calling.
    const origin = req.get("origin");
    if (origin && origin !== appOrigin) return res.status(403).json({ error: "origin not allowed" });
    if (config.authDisabled) {
      req.user = DEV_USER;
      return next();
    }

    const token = /^Bearer +(\S+)$/i.exec(req.get("authorization") ?? "")?.[1];
    if (!token) return res.set("WWW-Authenticate", "Bearer").status(401).json({ error: "unauthorized" });
    let sub;
    try {
      sub = await verify(token);
    } catch (e) {
      if (isProviderFailure(e)) {
        log.error?.("MCP: Token nicht prüfbar:", e.message);
        return res.status(503).json({ error: "identity provider unavailable" });
      }
      log.warn?.("MCP: Token abgelehnt:", e.message);
      return res.set("WWW-Authenticate", 'Bearer error="invalid_token"').status(401).json({ error: "invalid token" });
    }

    const user = db.getUser(sub);
    if (!user) return res.status(403).json({ error: "Unknown user: sign in to HV-Planer in the browser once, then try again." });
    if (db.getAccount(sub)?.blocked) return res.status(403).json({ error: "This user is blocked in HV-Planer." });
    req.user = user;
    next();
  };
}
