import assert from "node:assert/strict";
import net from "node:net";
import { after, before, describe, test } from "node:test";
import Provider from "oidc-provider";
import { createApp } from "../src/index.js";
import { loadConfig } from "../src/config.js";
import { SECRET, makeAppDir } from "./helpers.js";

/**
 * End-to-end test of the login flow against a real OIDC provider
 * (node-oidc-provider with dev login). Covers authorization code with
 * PKCE, state/nonce, the three client authentication methods and the allow lists.
 */

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/** Minimal cookie store with path handling (all servers run on 127.0.0.1). */
class Jar {
  cookies = new Map();
  header(path) {
    return [...this.cookies.values()]
      .filter((c) => path.startsWith(c.path))
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }
  store(res, defaultPath = "/") {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";").map((s) => s.trim());
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const path = attrs.find((a) => /^path=/i.test(a))?.slice(5) ?? defaultPath;
      const maxAge = attrs.find((a) => /^max-age=/i.test(a))?.slice(8);
      const key = `${name}|${path}`;
      if (value === "" || maxAge === "0") this.cookies.delete(key);
      else this.cookies.set(key, { name, value, path });
    }
  }
  get(name) {
    return [...this.cookies.values()].find((c) => c.name === name)?.value;
  }
}

async function request(jar, url, init = {}) {
  const u = new URL(url);
  // No reused connections: the test app starts several times on the same port.
  const headers = { Connection: "close", ...(init.headers || {}) };
  const cookie = jar.header(u.pathname);
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(url, { ...init, headers, redirect: "manual" });
  jar.store(res, u.pathname.replace(/\/[^/]*$/, "/") || "/");
  return res;
}

/** Follows redirects and fills in the provider's dev forms. */
async function browserLogin(jar, startUrl, account, { stopAtCallbackOf } = {}) {
  let url = startUrl;
  for (let i = 0; i < 20; i++) {
    if (stopAtCallbackOf && url.startsWith(stopAtCallbackOf)) return { callbackUrl: url };
    const res = await request(jar, url);
    if (res.status >= 300 && res.status < 400) {
      url = new URL(res.headers.get("location"), url).href;
      continue;
    }
    const body = await res.text();
    const formHtml = body.match(/<form[\s\S]*?<\/form>/)?.[0];
    const action = formHtml?.match(/action="([^"]+)"/)?.[1];
    if (res.status === 200 && action) {
      // Take over hidden fields (e.g. prompt=login|consent), add credentials
      const form = new URLSearchParams();
      for (const m of formHtml.matchAll(/<input[^>]*>/g)) {
        const name = m[0].match(/name="([^"]+)"/)?.[1];
        if (!name) continue;
        if (/type="hidden"/.test(m[0])) form.set(name, m[0].match(/value="([^"]*)"/)?.[1] ?? "");
        else if (name === "login") form.set(name, account);
        else form.set(name, "egal");
      }
      const post = await request(jar, new URL(action, url).href, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
      });
      assert.ok(post.status >= 300 && post.status < 400, `Formular ${action} → ${post.status}`);
      url = new URL(post.headers.get("location"), url).href;
      continue;
    }
    return { res, body, url };
  }
  throw new Error("Zu viele Weiterleitungen");
}

describe("OIDC-Anmeldung gegen Test-Provider", () => {
  let provider, providerServer, issuer, appPort, base;
  const apps = [];

  async function startApp(method, extra = {}) {
    const clientId = `hv-${method}`;
    const config = loadConfig({
      APP_URL: base,
      OIDC_ISSUER_URL: issuer,
      OIDC_PROVIDER_NAME: "Test-IdP",
      OIDC_CLIENT_ID: clientId,
      ...(method === "none" ? {} : { OIDC_CLIENT_SECRET: "geheim-" + method }),
      OIDC_ALLOW_HTTP: "true",
      SESSION_SECRET: SECRET,
      DB_PATH: ":memory:",
      APP_DIR: makeAppDir(),
      PORT: String(appPort),
      ...extra,
    });
    const { app, db } = createApp(config, { warn() {}, error() {}, log() {} });
    const server = await new Promise((r) => {
      const s = app.listen(appPort, "127.0.0.1", () => r(s));
    });
    apps.push({ server, db });
    return { config, server, db };
  }

  async function stopApp({ server, db }) {
    await new Promise((r) => server.close(r));
    db.close();
    apps.splice(apps.findIndex((a) => a.server === server), 1);
  }

  before(async () => {
    const providerPort = await freePort();
    appPort = await freePort();
    issuer = `http://127.0.0.1:${providerPort}`;
    base = `http://127.0.0.1:${appPort}`;

    const redirect = `${base}/api/auth/oidc/callback`;
    provider = new Provider(issuer, {
      clients: [
        { client_id: "hv-post", client_secret: "geheim-post", redirect_uris: [redirect], token_endpoint_auth_method: "client_secret_post" },
        { client_id: "hv-none", redirect_uris: [redirect], token_endpoint_auth_method: "none" },
      ],
      claims: { openid: ["sub"], email: ["email", "email_verified"], profile: ["name", "groups"] },
      scopes: ["openid", "email", "profile"],
      features: { devInteractions: { enabled: true } },
      cookies: { keys: ["k".repeat(32)] },
      pkce: { required: () => true },
      async findAccount(_ctx, id) {
        return {
          accountId: id,
          async claims() {
            return {
              sub: id,
              email: `${id}@example.com`,
              email_verified: true,
              name: `Nutzer ${id}`,
              groups: id === "chef" ? ["users", "hv-admins"] : ["users"],
            };
          },
        };
      },
    });
    providerServer = await new Promise((r) => {
      const s = provider.listen(providerPort, "127.0.0.1", () => r(s));
    });
  });

  after(async () => {
    for (const a of [...apps]) await stopApp(a);
    await new Promise((r) => providerServer.close(r));
  });

  /** Complete browser flow up to the callback; returns the provider's callback URL. */
  async function startLogin(jar, account, redirect) {
    const q = redirect === undefined ? "" : `?redirect=${encodeURIComponent(redirect)}`;
    const start = await request(jar, `${base}/api/auth/oidc/initiate${q}`);
    assert.equal(start.status, 302);
    const authUrl = start.headers.get("location");
    const { callbackUrl } = await browserLogin(jar, authUrl, account, { stopAtCallbackOf: `${base}/api/auth/oidc/callback` });
    return { start, authUrl, callbackUrl };
  }
  const exchange = (jar, code) =>
    request(jar, `${base}/api/auth/oidc/exchange`, {
      method: "POST",
      headers: { "X-HV-Client": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
  /** Calls the callback and, if successful, redeems the exchange code. */
  async function finishLogin(jar, callbackUrl) {
    const cb = await request(jar, callbackUrl);
    const loc = cb.status === 302 ? new URL(cb.headers.get("location"), base) : null;
    const code = loc?.searchParams.get("code");
    if (!code) return { cb, loc };
    return { cb, loc, code, ex: await exchange(jar, code) };
  }

  for (const method of ["post", "none"]) {
    test(`vollständiger Login (${method === "post" ? "Client mit Secret" : "öffentlicher Client"})`, async () => {
      const a = await startApp(method);
      try {
        const jar = new Jar();

        // 1. without a session: API 401, page redirects to the login page, /login and /config are public
        assert.equal((await request(jar, `${base}/api/plans`)).status, 401);
        const entry = await request(jar, `${base}/`);
        assert.equal(entry.status, 302);
        assert.equal(entry.headers.get("location"), "/login?redirect=%2F");
        const loginPage = await request(jar, `${base}/login`);
        assert.equal(loginPage.status, 200);
        assert.match(await loginPage.text(), /Mit Test-IdP anmelden/);
        const pub = await (await request(jar, `${base}/api/auth/oidc/config`)).json();
        assert.deepEqual(pub, { enabled: true, providerName: "Test-IdP" });

        // 2. start at the provider (PKCE, state, nonce, browser binding)
        const { start, authUrl, callbackUrl } = await startLogin(jar, "alice", "/");
        const u = new URL(authUrl);
        assert.equal(u.searchParams.get("code_challenge_method"), "S256");
        assert.ok(u.searchParams.get("code_challenge"));
        assert.ok(u.searchParams.get("state"));
        assert.ok(u.searchParams.get("nonce"));
        assert.equal(u.searchParams.get("redirect_uri"), `${base}/api/auth/oidc/callback`);
        assert.equal(u.searchParams.get("scope"), "openid email profile");
        assert.match(start.headers.get("set-cookie"), /hv_oidc_state=.*HttpOnly.*SameSite=Lax/);

        // 3. callback → one-time code, no session yet
        const { cb, loc, code, ex } = await finishLogin(jar, callbackUrl);
        assert.equal(cb.status, 302);
        assert.equal(loc.pathname, "/login");
        assert.ok(code, "Austausch-Code fehlt");
        assert.equal(jar.get("hv_oidc_state"), undefined, "Bindungs-Cookie sollte gelöscht sein");

        // 4. exchange → session
        assert.equal(ex.status, 200);
        const body = await ex.json();
        assert.equal(body.redirectUrl, "/");
        assert.equal(body.user.name, "Nutzer alice");
        assert.ok(jar.get("hv_session"), "Session-Cookie fehlt");
        const me = await request(jar, `${base}/api/me`);
        assert.equal(me.status, 200);
        assert.equal((await me.json()).email, "alice@example.com");
        assert.equal((await request(jar, `${base}/`)).status, 200);

        // 5. code can be used once only
        assert.equal((await exchange(jar, code)).status, 400);

        // 6. Abmelden: auch eine Kopie des Cookies gilt danach nicht mehr
        const copy = { headers: { Cookie: `hv_session=${jar.get("hv_session")}` } };
        assert.equal((await request(new Jar(), `${base}/api/me`, copy)).status, 200);
        const out = await request(jar, `${base}/api/auth/logout`, { method: "POST", headers: { "X-HV-Client": "1" } });
        assert.equal(out.status, 200);
        assert.equal(jar.get("hv_session"), undefined);
        assert.equal((await request(jar, `${base}/api/me`)).status, 401);
        assert.equal((await request(new Jar(), `${base}/api/me`, copy)).status, 401);
      } finally {
        await stopApp(a);
      }
    });
  }

  test("Admin-Rolle folgt der konfigurierten OIDC-Gruppe", async () => {
    const a = await startApp("post", { OIDC_ADMIN_GROUP: "hv-admins" });
    try {
      const login = async (account) => {
        const jar = new Jar();
        const { callbackUrl } = await startLogin(jar, account, "/");
        assert.equal((await finishLogin(jar, callbackUrl)).ex.status, 200);
        return jar;
      };
      const chef = await login("chef");
      assert.equal((await (await request(chef, `${base}/api/me`)).json()).admin, true);
      const alice = await login("alice");
      assert.equal((await (await request(alice, `${base}/api/me`)).json()).admin, false);
      const denied = await request(alice, `${base}/api/catalog`, {
        method: "POST",
        headers: { "X-HV-Client": "1", "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(denied.status, 403);
    } finally {
      await stopApp(a);
    }
  });

  test("gesperrte Nutzer können sich nicht anmelden", async () => {
    const a = await startApp("post");
    try {
      const login = async () => {
        const jar = new Jar();
        const { callbackUrl } = await startLogin(jar, "alice", "/");
        return { jar, ...(await finishLogin(jar, callbackUrl)) };
      };
      assert.equal((await login()).ex.status, 200);
      assert.equal(a.db.listAccounts()[0].sub, "alice"); // schon durch die Anmeldung bekannt
      a.db.updateAccount("alice", { blocked: true });
      const denied = await login();
      assert.equal(denied.loc.searchParams.get("error"), "blocked");
      assert.equal(denied.jar.get("hv_session"), undefined);
    } finally {
      await stopApp(a);
    }
  });

  test("Gruppenwechsel wirkt mit der nächsten Anmeldung", async () => {
    const a = await startApp("post", { OIDC_ADMIN_GROUP: "hv-admins" });
    try {
      a.db.upsertUser({ sub: "chef", name: "Chef", email: "", admin: false });
      const jar = new Jar();
      const { callbackUrl } = await startLogin(jar, "chef", "/");
      await finishLogin(jar, callbackUrl);
      assert.equal(a.db.getAccount("chef").groupAdmin, true);
    } finally {
      await stopApp(a);
    }
  });

  test("ohne OIDC_ADMIN_GROUP ist niemand Admin", async () => {
    const a = await startApp("post");
    try {
      const jar = new Jar();
      const { callbackUrl } = await startLogin(jar, "chef", "/");
      await finishLogin(jar, callbackUrl);
      assert.equal((await (await request(jar, `${base}/api/me`)).json()).admin, false);
    } finally {
      await stopApp(a);
    }
  });

  test("Austausch braucht Client-Header und gültigen Code", async () => {
    const a = await startApp("post");
    try {
      const jar = new Jar();
      const noHeader = await request(jar, `${base}/api/auth/oidc/exchange`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "x" }),
      });
      assert.equal(noHeader.status, 403);
      assert.equal((await exchange(jar, "gibt-es-nicht")).status, 400);
      assert.equal((await exchange(jar, undefined)).status, 400);
      assert.equal(jar.get("hv_session"), undefined);
    } finally {
      await stopApp(a);
    }
  });

  test("falscher State, fehlende Browser-Bindung und Wiederholung werden abgewiesen", async () => {
    const a = await startApp("post");
    try {
      const jar = new Jar();
      const { callbackUrl } = await startLogin(jar, "alice");

      const tampered = new URL(callbackUrl);
      tampered.searchParams.set("state", "gefaelscht");
      const bad = await request(jar, tampered.href);
      assert.equal(new URL(bad.headers.get("location"), base).searchParams.has("code"), false);

      // A planted callback link in a foreign browser (without the cookie) fails.
      const stranger = await request(new Jar(), callbackUrl);
      const loc = new URL(stranger.headers.get("location"), base);
      assert.equal(loc.searchParams.has("code"), false);
      assert.equal(loc.searchParams.get("error"), "expired");

      // Reusing the same callback in the same browser: the login cookie is gone
      const jar2 = new Jar();
      const first = await startLogin(jar2, "alice");
      const r1 = await finishLogin(jar2, first.callbackUrl);
      assert.equal(r1.ex.status, 200);
      const replay = await request(jar2, first.callbackUrl);
      assert.equal(new URL(replay.headers.get("location"), base).searchParams.has("code"), false);
    } finally {
      await stopApp(a);
    }
  });

  test("Austausch-Code gilt nur im Browser, der sich angemeldet hat", async () => {
    const a = await startApp("post");
    try {
      const jar = new Jar();
      const { callbackUrl } = await startLogin(jar, "alice");
      const cb = await request(jar, callbackUrl);
      const code = new URL(cb.headers.get("location"), base).searchParams.get("code");
      const stranger = new Jar();
      assert.equal((await exchange(stranger, code)).status, 400);
      assert.equal(stranger.get("hv_session"), undefined);
    } finally {
      await stopApp(a);
    }
  });

  test("viele begonnene Anmeldungen stören eine laufende nicht", async () => {
    const a = await startApp("post");
    try {
      const jar = new Jar();
      const { callbackUrl } = await startLogin(jar, "alice");
      for (let i = 0; i < 5100; i += 100) {
        await Promise.all(Array.from({ length: 100 }, () => request(new Jar(), `${base}/api/auth/oidc/initiate`).then((r) => r.arrayBuffer())));
      }
      assert.equal((await finishLogin(jar, callbackUrl)).ex.status, 200);
    } finally {
      await stopApp(a);
    }
  });

  test("Provider-Fehler werden auf der Login-Seite angezeigt", async () => {
    const a = await startApp("post");
    try {
      const res = await request(new Jar(), `${base}/api/auth/oidc/callback?error=access_denied&error_description=Abgelehnt`);
      const loc = new URL(res.headers.get("location"), base);
      assert.equal(loc.pathname, "/login");
      assert.equal(loc.searchParams.get("error"), "denied");
      assert.equal((await request(new Jar(), `${base}/api/auth/oidc/callback`)).status, 302);
    } finally {
      await stopApp(a);
    }
  });

  test("Rücksprungziel nach dem Login bleibt erhalten, externe Ziele nicht", async () => {
    const a = await startApp("post");
    try {
      for (const [ret, expected] of [
        ["/ANLEITUNG.md", "/ANLEITUNG.md"],
        ["//evil.example/x", "/"],
        ["https://evil.example", "/"],
        ["/api/plans", "/"],
        [`/${"a".repeat(5000)}`, "/"],
      ]) {
        const jar = new Jar();
        const { callbackUrl } = await startLogin(jar, "alice", ret);
        const { ex } = await finishLogin(jar, callbackUrl);
        assert.equal((await ex.json()).redirectUrl, expected, ret);
      }
    } finally {
      await stopApp(a);
    }
  });
});
