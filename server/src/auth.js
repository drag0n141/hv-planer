import express from "express";
import * as oidc from "openid-client";
import { OidcStateStore } from "./oidc-state.js";
import { clearCookie, parseCookies, setCookie, sign, verify } from "./session.js";

const SESSION_COOKIE = "hv_session";
const STATE_COOKIE = "hv_oidc_state";
const STATE_COOKIE_PATH = "/api/auth/oidc";

const BLOCKED = "Dein Zugang ist gesperrt. Bitte wende dich an einen Administrator.";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * Protection against cross-site requests: browsers do not set the header for forms
 * or foreign pages, and a cross-origin fetch with it would trigger a
 * preflight that this server never allows.
 */
export function requireClientHeader(req, res, next) {
  if (req.get("x-hv-client") !== "1") return res.status(403).json({ error: "missing client header" });
  next();
}

/**
 * Resolves a return target against the app URL and returns only path, query and hash.
 * Anything leaving the app's origin is discarded (no open redirect).
 */
export function safeRedirect(value, appUrl, fallback = "/") {
  const v = typeof value === "string" ? value.trim() : "";
  if (!v || /[\r\n\\]/.test(v)) return fallback;
  try {
    const app = new URL(appUrl);
    const u = new URL(v, app);
    if (u.origin !== app.origin) return fallback;
    const out = u.pathname + u.search + u.hash;
    if (out.startsWith("//") || out.startsWith("/api/") || out === "/login" || out.startsWith("/login?")) return fallback;
    return out;
  } catch {
    return fallback;
  }
}

/**
 * Admin is whoever is a member of the configured group according to the groups claim.
 * The claim may be a list or a single (also comma or space separated) string.
 */
export function isAdmin(claims, { adminGroup, groupsClaim }) {
  if (!adminGroup) return false;
  const raw = claims?.[groupsClaim];
  const groups = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/[\s,]+/) : [];
  return groups.includes(adminGroup);
}

/** Middleware: admins only. Requires a preceding requireAuth. */
export function requireAdmin(req, res, next) {
  if (req.user?.admin !== true) return res.status(403).json({ error: "Nur für Administratoren." });
  next();
}

function loginPage(providerName) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HV-Planer – Anmeldung</title>
<style>body{font-family:system-ui,sans-serif;background:#f4f5f7;color:#20242a;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;border:1px solid #c9ced6;border-radius:12px;padding:28px 32px;max-width:460px}
h1{font-size:20px;margin:0 0 10px}.err{color:#a83232}.btn{display:inline-block;margin-top:12px;padding:9px 16px;border-radius:6px;background:#2f5f9f;color:#fff;text-decoration:none}</style></head>
<body><main><h1>HV-Planer</h1><p id="msg"></p><a id="btn" class="btn" href="#" hidden>Mit ${esc(providerName)} anmelden</a>
<script>
(function(){
  var p=new URLSearchParams(location.search),msg=document.getElementById("msg"),btn=document.getElementById("btn");
  var redirect=p.get("redirect")||"/";
  var start="/api/auth/oidc/initiate?redirect="+encodeURIComponent(redirect);
  btn.href=start;
  function show(text,isErr){msg.textContent=text;msg.className=isErr?"err":"";btn.hidden=false}
  if(p.get("code")){
    msg.textContent="Anmeldung wird abgeschlossen …";
    fetch("/api/auth/oidc/exchange",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-HV-Client":"1"},body:JSON.stringify({code:p.get("code")})})
      .then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||("HTTP "+r.status));return j})})
      .then(function(j){location.replace(j.redirectUrl||"/")})
      .catch(function(e){show(e.message,true)});
  }else if(p.get("error")){
    show(p.get("error"),true);
  }else if(p.get("loggedout")){
    show("Du bist abgemeldet.",false);
  }else{
    location.replace(start);
  }
})();
</script></main></body></html>`;
}

/**
 * Registers the login routes (/login, /api/auth/*) and returns the middleware for protected paths.
 *
 * Flow as in common self-hosted apps:
 *   GET  /api/auth/oidc/initiate  → redirect to the identity provider (PKCE, state, nonce)
 *   GET  /api/auth/oidc/callback  → redeem the code at the provider, check the user,
 *                                   redirect to /login?code=<one-time exchange code>
 *   POST /api/auth/oidc/exchange  → exchange code for a session (HttpOnly cookie)
 *   GET  /api/auth/oidc/config    → public settings for the login page
 *
 * OIDC discovery happens lazily on the first login so the server also
 * starts while the identity provider is unreachable.
 */
export function setupAuth(app, config, db, log = console) {
  const { oidc: oc } = config;
  const secure = config.secureCookies;
  const now = () => Math.floor(Date.now() / 1000);
  const store = new OidcStateStore();

  let discovery = null;
  function getConfiguration() {
    if (!discovery) {
      const auth = oc.clientSecret ? oidc.ClientSecretPost(oc.clientSecret) : oidc.None();
      const options = oc.allowHttp ? { execute: [oidc.allowInsecureRequests] } : undefined;
      discovery = oidc
        .discovery(
          new URL(oc.issuer),
          oc.clientId,
          { redirect_uris: [config.redirectUri], response_types: ["code"] },
          auth,
          options
        )
        .catch((e) => {
          discovery = null; // try again on the next attempt
          throw e;
        });
    }
    return discovery;
  }

  function issueSession(res, user) {
    const payload = {
      t: "session",
      sub: String(user.sub),
      name: String(user.name || user.email || user.sub).slice(0, 120),
      email: user.email ? String(user.email).slice(0, 200) : "",
      admin: user.admin === true,
      exp: now() + config.sessionTtlSeconds,
    };
    setCookie(res, SESSION_COOKIE, sign(payload, config.sessionSecret), { maxAge: config.sessionTtlSeconds, secure });
    return payload;
  }

  const toLogin = (res, params) => res.redirect(`/login?${new URLSearchParams(params)}`);

  // ----- public routes -----
  app.get("/login", (_req, res) => {
    if (config.authDisabled) return res.redirect("/");
    res.set("Cache-Control", "no-store").type("html").send(loginPage(oc.providerName));
  });

  app.get("/api/auth/oidc/config", (_req, res) => {
    res.set("Cache-Control", "no-store").json({
      enabled: !config.authDisabled,
      providerName: oc.providerName,
    });
  });

  app.post("/api/auth/logout", requireClientHeader, (_req, res) => {
    clearCookie(res, SESSION_COOKIE, { secure });
    res.json({ ok: true });
  });

  if (!config.authDisabled) {
    app.get("/api/auth/oidc/initiate", async (req, res) => {
      try {
        const cfg = await getConfiguration();
        const redirectUrl = safeRedirect(req.query.redirect, config.appUrl);
        const state = oidc.randomState();
        const nonce = oidc.randomNonce();
        const codeVerifier = oidc.randomPKCECodeVerifier();
        const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
        store.storeState(state, { codeVerifier, nonce, redirectUrl });
        // Binds the flow to this browser (protection against planted callback links).
        setCookie(res, STATE_COOKIE, state, { maxAge: 600, path: STATE_COOKIE_PATH, secure });
        const url = oidc.buildAuthorizationUrl(cfg, {
          redirect_uri: config.redirectUri,
          scope: oc.scopes,
          state,
          nonce,
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
        });
        res.redirect(url.href);
      } catch (e) {
        log.error?.("OIDC-Start fehlgeschlagen:", e.message);
        toLogin(res, { error: `Anmeldung nicht möglich: ${oc.providerName} ist nicht erreichbar oder falsch konfiguriert.` });
      }
    });

    app.get("/api/auth/oidc/callback", async (req, res) => {
      const { code, state, error, error_description: errorDescription } = req.query;
      const cookieState = parseCookies(req.headers.cookie)[STATE_COOKIE];
      clearCookie(res, STATE_COOKIE, { path: STATE_COOKIE_PATH, secure });

      if (error) return toLogin(res, { error: String(errorDescription || error).slice(0, 300) });
      if (typeof code !== "string" || typeof state !== "string") {
        return toLogin(res, { error: "Autorisierungscode oder State fehlt." });
      }
      const stored = store.takeState(state);
      if (!stored || !cookieState || cookieState !== state) {
        return toLogin(res, { error: "Anmeldung abgelaufen oder nicht von diesem Browser gestartet. Bitte erneut anmelden." });
      }

      try {
        const cfg = await getConfiguration();
        const tokens = await oidc.authorizationCodeGrant(cfg, new URL(req.originalUrl, config.appUrl), {
          pkceCodeVerifier: stored.codeVerifier,
          expectedState: state,
          expectedNonce: stored.nonce,
          idTokenExpected: true,
        });
        let claims = { ...tokens.claims() };

        // If email or (for the admin role) the groups are missing in the ID token, ask the UserInfo endpoint.
        const needGroups = oc.adminGroup && claims[oc.groupsClaim] == null;
        if ((!claims.email || needGroups) && tokens.access_token) {
          try {
            claims = { ...(await oidc.fetchUserInfo(cfg, tokens.access_token, claims.sub)), ...claims };
          } catch (e) {
            log.warn?.("UserInfo-Abfrage fehlgeschlagen:", e.message);
          }
        }

        if (!claims.sub || !claims.email) {
          return toLogin(res, { error: `${oc.providerName} hat die Pflicht-Claims (email, sub) nicht geliefert.`, status: "400" });
        }
        if (db.getAccount(String(claims.sub))?.blocked) return toLogin(res, { error: BLOCKED });
        const exchangeCode = store.createExchangeCode({
          user: {
            sub: claims.sub,
            name: claims.name || claims.preferred_username || String(claims.email).split("@")[0],
            email: claims.email,
            admin: isAdmin(claims, oc),
          },
          redirectUrl: stored.redirectUrl || "/",
        });
        res.redirect(`/login?${new URLSearchParams({ code: exchangeCode })}`);
      } catch (e) {
        log.error?.("OIDC-Callback fehlgeschlagen:", e.message);
        toLogin(res, { error: `${oc.providerName} hat die Anmeldung nicht bestätigt. Bitte erneut versuchen.`, status: "400" });
      }
    });

    app.post("/api/auth/oidc/exchange", requireClientHeader, express.json({ limit: "4kb" }), (req, res) => {
      const code = req.body?.code;
      if (typeof code !== "string" || !code) return res.status(400).json({ error: "Ungültiger Code." });
      const result = store.consumeExchangeCode(code);
      if (!result) {
        return res.status(400).json({ error: "Ungültiger oder abgelaufener Login-Code. Bitte erneut anmelden." });
      }
      if (db.getAccount(String(result.user.sub))?.blocked) return res.status(403).json({ error: BLOCKED });
      const user = issueSession(res, result.user);
      db.recordLogin(user);
      res.set("Cache-Control", "no-store").json({
        redirectUrl: result.redirectUrl,
        user: { name: user.name, email: user.email },
      });
    });
  }

  /** Sets req.user or answers with 401 or a redirect to the login page. */
  function requireAuth(req, res, next) {
    if (config.authDisabled) {
      req.user = { sub: "dev", name: "Entwicklung", email: "", admin: true, groupAdmin: true };
      return next();
    }
    const session = verify(parseCookies(req.headers.cookie)[SESSION_COOKIE], config.sessionSecret, "session");
    if (session) {
      // Role and blocking come from the database so changes take effect immediately.
      // The session only fills in for users whose role has not been stored yet.
      const account = db.getAccount(session.sub);
      if (account?.blocked) {
        if (req.path.startsWith("/api/")) return res.status(403).json({ error: BLOCKED });
        return toLogin(res, { error: BLOCKED });
      }
      req.user = { ...session, admin: account?.localAdmin === true || (account?.groupAdmin ?? session.admin === true), groupAdmin: session.admin === true };
      // Sliding lifetime: renew the cookie when less than half the time is left.
      if (session.exp - now() < config.sessionTtlSeconds / 2) issueSession(res, session);
      return next();
    }
    if (req.path.startsWith("/api/")) return res.status(401).json({ error: "unauthorized" });
    if (req.method === "GET" || req.method === "HEAD") {
      return res.redirect(`/login?redirect=${encodeURIComponent(req.originalUrl)}`);
    }
    return res.status(401).end();
  }

  return { requireAuth, store };
}
