import { randomBytes } from "node:crypto";
import express from "express";
import * as oidc from "openid-client";
import { ExchangeCodeStore } from "./exchange-codes.js";
import { LOGIN_CSP, loginPage } from "./login-page.js";
import { clearCookie, parseCookies, setCookie, sign, tokenId, verify } from "./session.js";

const SESSION_COOKIE = "hv_session";
const STATE_COOKIE = "hv_oidc_state";
const EXCHANGE_COOKIE = "hv_oidc_exchange";
const OIDC_COOKIE_PATH = "/api/auth/oidc";
const LOGIN_TTL_SECONDS = 600;
/** The return target travels in the login cookie, which browsers limit to 4 KB. */
const MAX_REDIRECT = 1000;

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

/** User of the development mode without login. */
export const DEV_USER = { sub: "dev", name: "Entwicklung", email: "", admin: true, groupAdmin: true };

/** Middleware: admins only. Requires a preceding requireAuth. */
export function requireAdmin(req, res, next) {
  if (req.user?.admin !== true) return res.status(403).json({ error: "Nur für Administratoren." });
  next();
}

/**
 * Registers the login routes (/login, /api/auth/*) and returns the middleware for protected paths.
 *
 * Flow as in common self-hosted apps:
 *   GET  /api/auth/oidc/initiate  → redirect to the identity provider (PKCE, state, nonce)
 *   GET  /api/auth/oidc/callback  → redeem the code at the provider, check the user,
 *                                   redirect to /login?code=<one-time exchange code>
 *   POST /api/auth/oidc/exchange  → exchange code for a session (HttpOnly cookie);
 *                                   only in the browser that ran the callback
 *   GET  /api/auth/oidc/config    → public settings for the login page
 *
 * OIDC discovery happens lazily on the first login so the server also
 * starts while the identity provider is unreachable.
 */
export function setupAuth(app, config, db, log = console) {
  const { oidc: oc } = config;
  const secure = config.secureCookies;
  const now = () => Math.floor(Date.now() / 1000);
  const store = new ExchangeCodeStore();
  const BLOCKED = "Dein Zugang ist gesperrt. Bitte wende dich an einen Administrator.";
  /** Messages of the login page. The URL only carries the key, so links cannot show foreign text. */
  const LOGIN_ERRORS = {
    blocked: BLOCKED,
    unavailable: `Anmeldung nicht möglich: ${oc.providerName} ist nicht erreichbar oder falsch konfiguriert.`,
    denied: `${oc.providerName} hat die Anmeldung abgelehnt.`,
    incomplete: "Autorisierungscode oder State fehlt.",
    expired: "Anmeldung abgelaufen oder nicht von diesem Browser gestartet. Bitte erneut anmelden.",
    claims: `${oc.providerName} hat die Pflicht-Claims (email, sub) nicht geliefert.`,
    rejected: `${oc.providerName} hat die Anmeldung nicht bestätigt. Bitte erneut versuchen.`,
  };
  const loginError = (key) => (Object.hasOwn(LOGIN_ERRORS, key) ? LOGIN_ERRORS[key] : "Bitte erneut versuchen.");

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
      sid: randomBytes(16).toString("base64url"), // tells sessions of the same second apart
      exp: now() + config.sessionTtlSeconds,
    };
    setCookie(res, SESSION_COOKIE, sign(payload, config.sessionSecret), { maxAge: config.sessionTtlSeconds, secure });
    return payload;
  }

  /** The session of a request, or null if it is missing, expired or signed out. */
  function readSession(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const session = verify(token, config.sessionSecret, "session");
    return session && !db.isSessionRevoked(tokenId(token)) ? { ...session, tokenId: tokenId(token) } : null;
  }

  const toLogin = (res, error) => res.redirect(`/login?${new URLSearchParams({ error })}`);

  // ----- public routes -----
  app.get("/login", (req, res) => {
    if (config.authDisabled) return res.redirect("/");
    const { code, error, loggedout, redirect } = req.query;
    const state = code ? "pending" : error ? "error" : loggedout ? "loggedout" : "idle";
    const html = loginPage({
      providerName: oc.providerName,
      redirect: safeRedirect(redirect, config.appUrl),
      state,
      error: state === "error" ? loginError(String(error)) : "",
    });
    res.set({ "Cache-Control": "no-store", "Content-Security-Policy": LOGIN_CSP }).type("html").send(html);
  });

  app.get("/api/auth/oidc/config", (_req, res) => {
    res.set("Cache-Control", "no-store").json({
      enabled: !config.authDisabled,
      providerName: oc.providerName,
    });
  });

  app.post("/api/auth/logout", requireClientHeader, (req, res) => {
    const session = readSession(req);
    if (session) db.revokeSession(session.tokenId, session.exp);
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
        // Kept in the browser instead of server memory: binds the flow to this browser (protection
        // against planted callback links), and masses of started logins cannot evict each other.
        const login = {
          t: "login",
          state,
          nonce,
          codeVerifier,
          redirectUrl: redirectUrl.length > MAX_REDIRECT ? "/" : redirectUrl,
          exp: now() + LOGIN_TTL_SECONDS,
        };
        setCookie(res, STATE_COOKIE, sign(login, config.sessionSecret), { maxAge: LOGIN_TTL_SECONDS, path: OIDC_COOKIE_PATH, secure });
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
        toLogin(res, "unavailable");
      }
    });

    app.get("/api/auth/oidc/callback", async (req, res) => {
      const { code, state, error, error_description: errorDescription } = req.query;
      const login = verify(parseCookies(req.headers.cookie)[STATE_COOKIE], config.sessionSecret, "login");
      clearCookie(res, STATE_COOKIE, { path: OIDC_COOKIE_PATH, secure });

      if (error) {
        log.warn?.("OIDC-Provider meldet einen Fehler:", JSON.stringify([error, errorDescription]).slice(0, 300));
        return toLogin(res, "denied");
      }
      if (typeof code !== "string" || typeof state !== "string") {
        return toLogin(res, "incomplete");
      }
      if (!login || login.state !== state) return toLogin(res, "expired");

      try {
        const cfg = await getConfiguration();
        const tokens = await oidc.authorizationCodeGrant(cfg, new URL(req.originalUrl, config.appUrl), {
          pkceCodeVerifier: login.codeVerifier,
          expectedState: state,
          expectedNonce: login.nonce,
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
          return toLogin(res, "claims");
        }
        if (db.getAccount(String(claims.sub))?.blocked) return toLogin(res, "blocked");
        // The code only works together with this cookie, so a login link cannot be planted on someone else.
        const binding = randomBytes(32).toString("base64url");
        setCookie(res, EXCHANGE_COOKIE, binding, { maxAge: 60, path: OIDC_COOKIE_PATH, secure });
        const exchangeCode = store.createExchangeCode({
          binding,
          user: {
            sub: claims.sub,
            name: claims.name || claims.preferred_username || String(claims.email).split("@")[0],
            email: claims.email,
            admin: isAdmin(claims, oc),
          },
          redirectUrl: login.redirectUrl || "/",
        });
        res.redirect(`/login?${new URLSearchParams({ code: exchangeCode })}`);
      } catch (e) {
        log.error?.("OIDC-Callback fehlgeschlagen:", e.message);
        toLogin(res, "rejected");
      }
    });

    app.post("/api/auth/oidc/exchange", requireClientHeader, express.json({ limit: "4kb" }), (req, res) => {
      const code = req.body?.code;
      if (typeof code !== "string" || !code) return res.status(400).json({ error: "Ungültiger Code." });
      const result = store.consumeExchangeCode(code);
      const binding = parseCookies(req.headers.cookie)[EXCHANGE_COOKIE];
      clearCookie(res, EXCHANGE_COOKIE, { path: OIDC_COOKIE_PATH, secure });
      if (!result || result.binding !== binding) {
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
      req.user = DEV_USER;
      return next();
    }
    // Sessions have a fixed lifetime: signing in again asks the provider whether the account still exists.
    const session = readSession(req);
    if (session) {
      // Role and blocking come from the database so changes take effect immediately.
      // The session only fills in for users whose role has not been stored yet.
      const account = db.getAccount(session.sub);
      if (account?.blocked) {
        if (req.path.startsWith("/api/")) return res.status(403).json({ error: BLOCKED });
        return toLogin(res, "blocked");
      }
      const groupAdmin = account?.groupAdmin ?? session.admin === true;
      req.user = { ...session, admin: account?.localAdmin === true || groupAdmin, groupAdmin };
      return next();
    }
    if (req.path.startsWith("/api/")) return res.status(401).json({ error: "unauthorized" });
    if (req.method === "GET" || req.method === "HEAD") {
      return res.redirect(`/login?redirect=${encodeURIComponent(req.originalUrl)}`);
    }
    return res.status(401).end();
  }

  return { requireAuth, store, getConfiguration };
}
