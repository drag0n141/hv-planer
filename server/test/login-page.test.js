import assert from "node:assert/strict";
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

test("Login-Seite maskiert Fehlertexte", async () => {
  const error = await page(`?error=${encodeURIComponent('<img src=x onerror="alert(1)">')}`);
  assert.match(error, /<body data-state="error">/);
  assert.match(error, /&lt;img src=x onerror=&quot;/);
  assert.doesNotMatch(error, /<img/);
});
