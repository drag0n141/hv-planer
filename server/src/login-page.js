/**
 * Login page. Rendered on the server because the app and its assets are only
 * delivered with a session; therefore everything (CSS, drawing, icon) is inline.
 * Colours follow the design tokens in app/src/app.css.
 */

import { createHash } from "node:crypto";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const LOGO = `<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="6" fill="#1d2733"/><path d="M6 7h5v18H6zM13.5 7h5v18h-5zM21 7h5v18h-5z" fill="#fff"/><path d="M6 21h5v4H6z" fill="#8a5a2b"/><path d="M13.5 21h5v4h-5z" fill="#1c1c1c"/><path d="M21 21h5v4h-5z" fill="#8b929b"/></svg>`;
const FAVICON = `data:image/svg+xml,${encodeURIComponent(LOGO.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"'))}`;

// ---------- Drawing: a small distribution board, 12 TE per row ----------
const TE = 30;
const ROW_H = 158;
const DEV_H = 104;
const PHASES = ["l1", "l2", "l3"];

/** Devices per row: name, width in TE, colour role, poles, optional circuit label. */
const ROWS = [
  [
    { name: "Hauptschalter", te: 3, role: "switch", poles: PHASES, main: true },
    { name: "Überspannungsschutz", te: 4, role: "spd", poles: [...PHASES, "n"], window: true },
    { name: "LS 3P", te: 3, role: "protection", poles: PHASES, label: "Herd" },
  ],
  [
    { name: "RCD 4P", te: 4, role: "rcd", poles: [...PHASES, "n"], rcd: true },
    ...["Küche", "Bad", "Gast", "Flur", "Büro", "Garten"].map((label, i) => ({
      name: "LS 1P", te: 1, role: "protection", poles: [PHASES[i % 3]], label,
    })),
  ],
  [
    { name: "RCD 4P", te: 4, role: "rcd", poles: [...PHASES, "n"] },
    { name: "LS 3P", te: 3, role: "protection", poles: PHASES, label: "Wallbox" },
    ...["Keller", "Garage"].map((label, i) => ({ name: "LS 1P", te: 1, role: "protection", poles: [PHASES[i]], label })),
  ],
];

function device(d, x, y, order) {
  const w = d.te * TE;
  const cx = w / 2;
  const pole = w / d.poles.length;
  const narrow = d.te === 1;
  const text = narrow
    ? `<text class="name" transform="translate(${cx + 3.5} 90) rotate(-90)">${d.label}</text>`
    : `<text class="name" x="${cx}" y="22" text-anchor="middle"${d.window ? ` textLength="${w - 16}" lengthAdjust="spacingAndGlyphs"` : ""}>${d.label ?? d.name}</text>`;
  const leverY = narrow ? 14 : 38;
  const leverW = Math.min(w - 14, 16 + d.te * 10);
  const control = d.window
    ? d.poles.map((_, i) => `<rect class="window" x="${pole * (i + 0.5) - 6}" y="44" width="12" height="18" rx="2"/>`).join("")
    : `<rect class="slot" x="${cx - leverW / 2}" y="${leverY}" width="${leverW}" height="30" rx="3"/>
<rect class="lever" x="${cx - leverW / 2 + 2}" y="${leverY + 2}" width="${leverW - 4}" height="12" rx="2"/>`;
  const poles = d.poles.map((p, i) => `<rect class="pole ${p}" x="${i * pole}" y="${DEV_H - 10}" width="${pole}" height="10"/>`).join("");
  return `<g class="dev${d.main ? " main" : ""}${d.rcd ? " rcd" : ""}" style="--i:${order}" transform="translate(${x} ${y})">
<rect class="body" width="${w}" height="${DEV_H}"/><rect width="${w}" height="5" fill="var(--role-${d.role})"/>${text}${control}${poles}</g>`;
}

function board() {
  let order = 0;
  const rows = ROWS.map((devices, r) => {
    const y = 26 + r * ROW_H;
    let x = 0;
    const drawn = devices.map((d) => {
      const g = device(d, x, y, order++);
      x += d.te * TE;
      return g;
    });
    const te = x / TE;
    return `<g class="row"><rect class="rail" x="-8" y="${y + 38}" width="${12 * TE + 16}" height="28"/>
<text class="meta" x="0" y="${y - 9}">Reihe ${r + 1}</text><text class="meta" x="${12 * TE}" y="${y - 9}" text-anchor="end">${te} / 12 TE</text>
${drawn.join("")}</g>`;
  });
  const h = ROWS.length * ROW_H + 8;
  return `<svg class="board" viewBox="-20 -8 ${12 * TE + 40} ${h}" aria-hidden="true"><rect class="field" x="-19" y="-7" width="${12 * TE + 38}" height="${h - 2}" rx="8"/>${rows.join("")}</svg>`;
}
const BOARD = board();

const CSS = `
:root{color-scheme:light dark;--surface:#fff;--border:#d3d9e0;--text:#1a2029;--text-2:#55606e;--chrome:#1d2733;
--accent:#0b6bcb;--accent-hover:#0958a8;--on-accent:#fff;--danger:#b3261e;--danger-soft:#fbe9e7;
--l1:#8a5a2b;--l2:#1c1c1c;--l3:#858c95;--n:#2f7fd6;
--role-rcd:#c9772b;--role-protection:#56708f;--role-switch:#b3261e;--role-spd:#8a7400;
--field-bg:#f8f9fb;--rail:#b9c1cb;--device:#fff;--device-stroke:#6b7583;--slot:#d3d9e0;--lever:#55606e;--live:#1f7a3d}
@media (prefers-color-scheme:dark){:root{--surface:#12171d;--border:#323d4b;--text:#e8edf2;--text-2:#a8b3c0;--chrome:#0a0e12;
--accent:#58a6ff;--accent-hover:#79b8ff;--on-accent:#06121f;--danger:#ff7b72;--danger-soft:#3d1a18;
--l1:#b57a3f;--l2:#e8edf2;--l3:#a2a9b3;--role-protection:#7290b5;--role-switch:#ff7b72;--role-spd:#c2a100;
--field-bg:#1a2029;--rail:#3b4654;--device:#2a333f;--device-stroke:#8492a3;--slot:#161c24;--lever:#a8b3c0;--live:#56c271}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;grid-template-columns:minmax(400px,2fr) 3fr;background:var(--surface);color:var(--text);
font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
main{display:flex;flex-direction:column;padding:32px clamp(24px,4vw,64px);padding-bottom:max(32px,env(safe-area-inset-bottom))}
.brand{display:flex;align-items:center;gap:12px;font-size:18px;font-weight:650}
.logo{width:36px;height:36px;flex:none}
.panel{width:100%;max-width:400px;margin:auto 0;padding:32px 0}
h1{margin:0 0 8px;font-size:32px;line-height:1.2;font-weight:650;letter-spacing:-.01em;text-wrap:balance}
p{margin:0;color:var(--text-2);text-wrap:pretty}
.err{margin-top:16px;padding:12px 16px;border-radius:6px;background:var(--danger-soft);color:var(--danger);overflow-wrap:anywhere}
.btn{display:flex;align-items:center;justify-content:center;min-height:48px;margin:28px 0 12px;padding:10px 20px;border-radius:6px;
background:var(--accent);color:var(--on-accent);font-weight:600;text-align:center;text-decoration:none;overflow-wrap:anywhere}
.btn:hover{background:var(--accent-hover)}
.btn:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.hint{font-size:14px}
[hidden]{display:none!important}
.stage{display:grid;place-items:center;min-width:0;padding:32px;background:var(--chrome);overflow:hidden}
.board{display:block;width:100%;max-width:600px;max-height:calc(100vh - 64px)}
.field{fill:var(--field-bg);stroke:var(--border)}
.rail{fill:var(--rail)}
.body{fill:var(--device);stroke:var(--device-stroke)}
.board text{font-size:11px;fill:var(--text-2)}
.board .name{font-weight:600;fill:var(--text)}
.slot{fill:var(--slot)}
.window{fill:var(--slot);transition:fill .2s calc(var(--i)*45ms)}
.lever{fill:var(--lever);transform:translateY(14px);transition:transform .16s calc(var(--i)*45ms) ease-out,fill .16s calc(var(--i)*45ms)}
.pole{opacity:.3;transition:opacity .2s calc(var(--i)*45ms)}
.l1{fill:var(--l1)}.l2{fill:var(--l2)}.l3{fill:var(--l3)}.n{fill:var(--n)}
/* Hovering or focusing the button and a running login switch the board on; an error trips the RCD in row 2. */
body:has(.btn:hover) .lever,body:has(.btn:focus-visible) .lever,[data-state=pending] .lever{transform:none}
body:has(.btn:hover) .main .lever,body:has(.btn:focus-visible) .main .lever,[data-state=pending] .main .lever{fill:var(--live)}
body:has(.btn:hover) .window,body:has(.btn:focus-visible) .window,[data-state=pending] .window{fill:var(--live)}
body:has(.btn:hover) .pole,body:has(.btn:focus-visible) .pole,[data-state=pending] .pole{opacity:1}
body[data-state=error]:not(:has(.btn:hover,.btn:focus-visible)) .rcd .lever{fill:var(--danger)}
body[data-state=error]:not(:has(.btn:hover,.btn:focus-visible)) .rcd .body{stroke:var(--danger);stroke-width:2}
@media (max-width:820px){
body{grid-template-columns:1fr;grid-template-rows:auto 1fr}
.stage{order:-1;height:min(34vh,300px);padding:24px 20px 0;padding-top:max(24px,env(safe-area-inset-top));place-items:start center}
.board{max-width:440px;max-height:none}
main{padding:24px 24px max(24px,env(safe-area-inset-bottom))}
.panel{margin:0 auto;padding:28px 0 0}
.brand{width:100%;max-width:400px;margin:0 auto}
h1{font-size:28px}}
@media (max-width:820px) and (max-height:640px){.stage{height:120px}}
@media (max-width:820px) and (max-height:480px){.stage{display:none}}
@media (prefers-reduced-motion:reduce){.lever,.pole,.window{transition:none}}
`;

/** Redeems the one-time code; without a code it only marks the login as started. */
const SCRIPT = `
(function(){
  var body=document.body,$=function(id){return document.getElementById(id)};
  var initial=body.dataset.state,code=new URLSearchParams(location.search).get("code");
  $("btn").addEventListener("click",function(e){if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey)body.dataset.state="pending"});
  addEventListener("pageshow",function(e){if(e.persisted)body.dataset.state=initial});
  if(!code||initial!=="pending")return;
  fetch("/api/auth/oidc/exchange",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-HV-Client":"1"},body:JSON.stringify({code:code})})
    .catch(function(){throw new Error("Server nicht erreichbar. Bitte erneut anmelden.")})
    .then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok)throw new Error(j.error||("Fehler "+r.status));return j})})
    .then(function(j){location.replace(j.redirectUrl||"/")})
    .catch(function(e){
      initial=body.dataset.state="error";
      $("title").textContent="Anmeldung fehlgeschlagen";
      $("text").hidden=true;
      $("err").textContent=e.message;$("err").hidden=false;
      $("action").hidden=false;
    });
})();
`;

const hash = (s) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;
/** Allows exactly the inline script above. */
export const LOGIN_CSP = `default-src 'none'; script-src ${hash(SCRIPT)}; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

const TEXTS = {
  idle: ["Anmelden", "Verteilerschränke planen und dokumentieren."],
  loggedout: ["Du bist abgemeldet", "Melde dich wieder an, um weiterzuarbeiten."],
  error: ["Anmeldung fehlgeschlagen", ""],
  pending: ["Anmeldung läuft", "Einen Moment, deine Pläne werden gleich geöffnet."],
};

/**
 * @param {object} o
 * @param {string} o.providerName label of the identity provider
 * @param {string} o.redirect already validated return target
 * @param {"idle" | "loggedout" | "error" | "pending"} o.state
 * @param {string} [o.error] message for the state "error"
 */
export function loginPage({ providerName, redirect, state, error = "" }) {
  const [title, text] = TEXTS[state];
  const provider = esc(providerName);
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1d2733"><title>HV-Planer – Anmeldung</title><link rel="icon" type="image/svg+xml" href="${FAVICON}">
<style>${CSS}</style></head>
<body data-state="${state}">
<main><div class="brand">${LOGO}HV-Planer</div>
<div class="panel"><div aria-live="polite"><h1 id="title">${title}</h1><p id="text"${text ? "" : " hidden"}>${text}</p>
<p id="err" class="err"${error ? "" : " hidden"}>${esc(error)}</p></div>
<div id="action"${state === "pending" ? " hidden" : ""}><a id="btn" class="btn" href="/api/auth/oidc/initiate?redirect=${esc(encodeURIComponent(redirect))}">Mit ${provider} anmelden</a>
<p class="hint">Du wirst zu ${provider} weitergeleitet und kommst danach hierher zurück.</p></div></div></main>
<div class="stage">${BOARD}</div>
<script>${SCRIPT}</script></body></html>`;
}
