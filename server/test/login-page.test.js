import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { startApp } from "./helpers.js";

let app;
before(async () => {
  app = await startApp({ OIDC_PROVIDER_NAME: "A & <b>" });
});
after(() => app.close());

const page = async (query = "") => (await fetch(`${app.base}/login${query}`)).text();

test("Login-Seite zeigt den Button mit geprüftem Rücksprungziel", async () => {
  const idle = await page("?redirect=%2Fp%2F7");
  assert.match(idle, /<body data-state="idle">/);
  assert.match(idle, /href="\/api\/auth\/oidc\/initiate\?redirect=%2Fp%2F7"/);
  assert.match(idle, /Mit A &amp; &lt;b&gt; anmelden/);
  assert.match(await page("?redirect=https%3A%2F%2Fevil.example"), /initiate\?redirect=%2F"/);
});

test("Login-Seite zeigt Abmeldung und laufende Anmeldung", async () => {
  assert.match(await page("?loggedout=1"), /Du bist abgemeldet/);
  assert.match(await page("?code=abc"), /<body data-state="pending">[\s\S]*id="action" hidden/);
});

test("Login-Seite zeigt nur eigene Fehlertexte", async () => {
  assert.match(await page("?error=blocked"), /<body data-state="error">[\s\S]*Dein Zugang ist gesperrt/);
  assert.match(await page("?error=denied"), /A &amp; &lt;b&gt; hat die Anmeldung abgelehnt/);
  for (const key of ["fremder Text <img src=x>", "constructor", "__proto__"]) {
    const html = await page(`?error=${encodeURIComponent(key)}`);
    assert.match(html, /<body data-state="error">[\s\S]*Bitte erneut versuchen/);
    assert.doesNotMatch(html, /fremder Text|<img|native code/);
  }
});

test("Content-Security-Policy erlaubt nur das eigene Skript", async () => {
  const res = await fetch(`${app.base}/login`);
  const script = (await res.text()).match(/<script>([\s\S]*)<\/script>/)[1];
  const hash = createHash("sha256").update(script).digest("base64");
  assert.ok(res.headers.get("content-security-policy").includes(`script-src 'sha256-${hash}';`));
});
