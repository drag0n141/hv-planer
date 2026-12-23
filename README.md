# HV-Planer Server

Server edition of **HV-Planer** (browser-based fuse box / distribution board documentation) with

- **OIDC login built into the application** (Authorization Code + PKCE, state, nonce)
- **SQLite storage** (Node's built-in `node:sqlite`, no native dependencies)
- plan list, **autosave**, **version history** with restore, and conflict detection

The application is served at `/` by `app/`, written with Svelte and TypeScript. It is responsive on desktop,
tablet and phone and includes a device catalog maintained in an admin UI. Old `/v2` URLs permanently redirect
to the corresponding root URLs.

## Quick start (local, no OIDC)

```bash
cd app && npm ci && npm run build      # builds the new interface into app/dist
cd ../server && npm ci
APP_URL=http://localhost:8080 AUTH_DISABLED=true npm start
```

Then open <http://localhost:8080/>. `AUTH_DISABLED=true` is for development only – there is no login at all
in that mode, and everyone is a catalog admin.

For frontend work run `npm run dev` in `app/` next to the server; Vite proxies `/api` to port 8080.

## Running with OIDC

1. Create a client in your identity provider with the redirect URI **`<APP_URL>/api/auth/oidc/callback`**.
   Without a client secret the client is treated as a public client (PKCE only).
2. Set the environment variables (see `.env.example`). Required: `APP_URL`, `SESSION_SECRET` (≥ 32 chars),
   `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`.
3. Start it with Docker Compose:

   ```bash
   cp .env.example .env   # fill in the values
   docker compose up -d
   ```

   Generate the session secret with `openssl rand -hex 32` and put it into `.env` as `SESSION_SECRET`.
   Changing it later signs everyone out; plans are not affected. Keep it out of Git (or encrypted).

   The compose file uses the published image `ghcr.io/drag0n141/hv-planer:latest`; `docker compose up -d --build`
   builds it locally instead. Data lives in the `hv_planer_data` volume (`/data`).

| Variable | Default | Description |
|---|---|---|
| `APP_URL` | – | Public URL of the app, no trailing slash |
| `SESSION_SECRET` | – | Signs session cookies, at least 32 characters (see below) |
| `OIDC_ISSUER_URL` | – | Issuer URL (discovery via `/.well-known/openid-configuration`) |
| `OIDC_CLIENT_ID` | – | Client ID |
| `OIDC_CLIENT_SECRET` | – | Empty = public client; otherwise `client_secret_post` |
| `OIDC_PROVIDER_NAME` | `OIDC Provider` | Label of the login button |
| `OIDC_SCOPES` | `openid email profile` | Requested scopes |
| `OIDC_ADMIN_GROUP` | – | Members of this group are admins (device catalog, user management). Empty = no admins by group |
| `OIDC_GROUPS_CLAIM` | `groups` | Claim (ID token or UserInfo) that lists the user's groups |
| `SESSION_TTL_HOURS` | `168` | Session lifetime, renewed on activity |
| `HISTORY_KEEP` | `50` | Versions kept per plan |
| `HISTORY_MIN_INTERVAL_MINUTES` | `10` | At most one history version per interval |
| `DB_PATH` | `/data/hv-planer.sqlite` (image) | SQLite file |
| `MAX_BODY_MB` | `5` | Maximum plan size |
| `PORT` | `8080` | Listen port |
| `APP_DIR` | `/app/app` (image) | Built new interface (`app/dist`) |

Who may sign in is controlled by the identity provider (e.g. by assigning the application to users or groups there); the app accepts every user the provider authenticates unless an admin has blocked them in the app (see "User management").

## Interface

The interface covers the functions of the previous planner and adds a device catalog, a view mode and a layout
that works on phones.

- **Views:** cabinet (SVG, pan and zoom, pinch on touch) with a rail detail view and TE ruler, device list (labels
  editable in place), logic plan by RCD group (or as a feed tree from the sources), circuit diagram with one sheet
  per RCD, symbols and separate N/PE, a sheet for surge protection, bill of materials with CSV export, plausibility
  check. Every view prints via the menu.
- **Cabinet:** TE devices snap to whole TE, terminal blocks to 0.1 mm and to neighbouring edges. Placing, moving or
  widening a device pushes the devices to its right along. Every device can be resized (TE in half steps or mm).
  Busbar, start phase and row order are set directly in each row's header; "Phasen automatisch ausgleichen" rotates
  the start phases L1/L3/L2 and re-attaches wired breakers accordingly.
- **Phases and wiring:** unwired breakers take their phase from the row's busbar, which follows the actual phase
  order of the RCD 4P, main switch or changeover switch to its left. Outputs with the wrong phase or no free slot
  cannot be selected; the RCD 4P (and devices marked as such in the catalog) may be fed with rotated phases.
  A device can also be fixed to L1/L2/L3/N or documented as 3P or "none". Main-line tap-off terminals connect a
  complete outlet set in one step.
- **RCD groups** are set on the RCD and inherited by every device behind it; logic plan, circuit diagram and the
  neutral-conductor hint follow the group.
- **View and edit mode:** phones and tablets start in view mode – tap a device to see what feeds it and what it
  supplies, or use the search. Editing is one tap away: pick a device from the palette and tap a rail; drag with the
  mouse or long-press on touch. Undo/redo, autosave, conflict detection, version history and sharing work as before.
  If the session expires, the editor stays open with a notice; after signing in again (e.g. in another tab) pending
  changes are saved.
- **Device catalog:** the built-in devices live in `server/src/catalog-builtin.js` and are synced into the database
  on start. Catalog admins add their own devices at `/admin` (width in TE or mm, inputs, outputs, which input an
  output passes on, busbar behaviour, rotated phases, circuit symbol, placeholder), hide built-in ones or copy them
  as a template. Built-in devices cannot be edited, so application updates never overwrite local changes.
- **User management:** admins see everyone who has signed in at `/admin/users`, with role, last activity and the
  names of their plans (not the content). They can grant admin rights in addition to the group and block users.
  Both take effect immediately, also for sessions that are already open. A blocked user's plans and shares are kept.
  Accounts and passwords stay with the identity provider. Nobody can change their own access, and rights that come
  from the group can only be removed there. The first admin always comes from `OIDC_ADMIN_GROUP`.
- **Admins** are the members of `OIDC_ADMIN_GROUP` and users who were granted the role in the app. The provider has to send the groups claim; many need an
  extra scope for that (e.g. add `groups` to `OIDC_SCOPES`). The group is read at sign-in, so a change there takes
  effect with the next login.
- **Plans keep a snapshot** of the device definitions they use. Changing or deleting a catalog entry never alters
  existing plans; the device properties offer an update when the catalog entry has changed.
- **Per browser** (not stored in the plan): zoom and viewport per plan, "Zur Auswahl springen", rail detail view.

The app requires the Node server for authentication, persistence and catalog synchronization; it is not a standalone
`file://` application. JSON import and export remain available for portable plan files.

### Plans from the previous interface

`GET /api/plans` returns all plan formats by default. `?format=legacy` and `?format=v2` optionally filter by format.
The app lists everything, shows old plans read-only and offers **"Als Kopie übernehmen"**, which converts the plan
into a new one and leaves the original untouched. JSON files exported from the previous interface can be imported
the same way. Device types that the new catalog does not know are kept as placeholders without terminals.

## Login flow

1. `/login` shows the login page; its button starts `GET /api/auth/oidc/initiate`, which redirects to the provider (Authorization Code + PKCE S256,
   state, nonce). State and PKCE verifier are kept server-side in memory; a short-lived cookie additionally
   binds the flow to the browser that started it.
2. The provider calls `GET /api/auth/oidc/callback`. The server redeems the code.
3. The browser is redirected to `/login?code=…` with a **one-time exchange code** (valid for 60 s). The login
   page redeems it via `POST /api/auth/oidc/exchange` and receives the session (HttpOnly cookie).
4. `GET /api/auth/oidc/config` publicly returns `enabled` and `providerName`; `POST /api/auth/logout` ends the session.

The provider must return the `sub` and `email` claims. State is held in memory, so run a single instance;
a restart only aborts logins that are in progress.

## Security

Signed HttpOnly / SameSite=Lax cookies, CSRF protection through a required `X-HV-Client` header on state-changing
requests, open-redirect protection on login, parameterized SQL, plan list rendered via `textContent` (no XSS).
Run behind TLS (an `https://` `APP_URL` enables `Secure` cookies). Run exactly **one** instance (SQLite, in-memory login state).

## Backup

Do not simply copy a live SQLite file: use `sqlite3 /data/hv-planer.sqlite ".backup /backup/hv.sqlite"`,
Litestream, or volume snapshots.

## Tests

- `cd server && npm test` – API, catalog and admin role, end-to-end OIDC login (against `oidc-provider`) and
  delivery of the app and its assets.
- `cd app && npm test` – plan model, phase and busbar resolution, reports and the import of old plans (Vitest);
  `npm run check` type-checks the Svelte code.
