# HV-Planer

Plan and document electrical distribution boards in the browser: place devices on DIN rails, wire them, and get
the device list, logic plan, circuit diagram and bill of materials from the same plan.

![Cabinet view with device palette, two fields and the properties of the selected breaker](docs/screenshots/cabinet.png)

- **Self-hosted:** one container, SQLite storage, no external database
- **Sign-in through your identity provider** (OIDC), with roles and blocking managed in the app
- **Autosave, version history and sharing**, with conflict detection when two people edit the same plan
- **Works on desktop, tablet and phone**

The interface is in German.

> [!IMPORTANT]
> HV-Planer documents space and logical wiring. It does not check compliance with standards, selectivity,
> short-circuit current, cable cross-sections or disconnection conditions, and it does not replace an inspection
> by a qualified electrician.

## Contents

- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Installation](#installation)
- [Configuration](#configuration)
- [Features](#features)
- [Administration](#administration)
- [Operation](#operation)
- [Development](#development)
- [Technical details](#technical-details)

## Screenshots

| Device list | Logic plan |
|---|---|
| ![Device list with position, phase, label, inputs and outputs](docs/screenshots/list.png) | ![Logic plan grouped by RCD](docs/screenshots/logic-plan.png) |
| **Circuit diagram** | **Device catalog** |
| ![Circuit diagram with one sheet per RCD](docs/screenshots/circuit-diagram.png) | ![Device catalog with built-in devices](docs/screenshots/catalog.png) |
| **User management** | **Login page** |
| ![User management with roles and last activity](docs/screenshots/users.png) | ![Login page](docs/screenshots/login.png) |

On the phone, a tap on a device shows what feeds it and what it supplies:

<p>
  <img src="docs/screenshots/phone-view.png" alt="Cabinet view on a phone" width="280">
  <img src="docs/screenshots/phone-details.png" alt="Details of a breaker on a phone with its feed path" width="280">
</p>

## Quick start

To try it locally without an identity provider (Node.js 22.13 or newer; the image and CI use 24):

```bash
cd app && npm ci && npm run build
cd ../server && npm ci
APP_URL=http://localhost:8080 AUTH_DISABLED=true npm start
```

Then open <http://localhost:8080/>.

> [!WARNING]
> `AUTH_DISABLED=true` is for development only. There is no login in that mode and everyone is an admin.

## Installation

1. **Create a client in your identity provider** with the redirect URI `<APP_URL>/api/auth/oidc/callback`.
   The provider must return the `sub` and `email` claims.
2. **Create the configuration** and fill in the [required variables](#required):

   ```bash
   cp .env.example .env
   openssl rand -hex 32   # value for SESSION_SECRET
   ```

3. **Start the container:**

   ```bash
   docker compose up -d
   ```

This uses the published image `ghcr.io/drag0n141/hv-planer:latest`. To build it locally instead, run
`docker compose up -d --build`. Data is stored in the `hv_planer_data` volume (`/data`).

Run the app behind TLS. An `https://` address in `APP_URL` enables `Secure` cookies.

## Configuration

All settings are environment variables, see [`.env.example`](.env.example).

### Required

| Variable | Description |
|---|---|
| `APP_URL` | Public URL of the app, no trailing slash |
| `SESSION_SECRET` | Signs session cookies, at least 32 characters. Keep it out of Git. Changing it signs everyone out; plans are not affected |
| `OIDC_ISSUER_URL` | Issuer URL (discovery via `/.well-known/openid-configuration`) |
| `OIDC_CLIENT_ID` | Client ID |

### Login and roles

| Variable | Default | Description |
|---|---|---|
| `OIDC_CLIENT_SECRET` | – | Sent as `client_secret_post`. Empty = public client (PKCE only) |
| `OIDC_PROVIDER_NAME` | `OIDC Provider` | Label of the login button |
| `OIDC_SCOPES` | `openid email profile` | Requested scopes |
| `OIDC_ADMIN_GROUP` | – | Members of this group are admins. Empty = no admins by group |
| `OIDC_GROUPS_CLAIM` | `groups` | Claim (ID token or UserInfo) that lists the user's groups |
| `SESSION_TTL_HOURS` | `168` | Fixed session lifetime; afterwards users sign in again at the provider |

### Storage and server

| Variable | Default | Description |
|---|---|---|
| `HISTORY_KEEP` | `50` | Versions kept per plan |
| `HISTORY_MIN_INTERVAL_MINUTES` | `10` | At most one history version per interval |
| `MAX_BODY_MB` | `5` | Maximum plan size |
| `PORT` | `8080` | Listen port |
| `DB_PATH` | `/data/hv-planer.sqlite` (image) | SQLite file |
| `APP_DIR` | `/app/app` (image) | Built interface (`app/dist`); use an absolute path |

## Features

### Views

| View | Shows |
|---|---|
| **Schrank** (cabinet) | Fields and rows to scale, with zoom, pan and pinch, plus an enlarged view of the selected rail with a TE ruler |
| **Liste** (device list) | All devices by position; labels can be edited in place |
| **Logikplan** (logic plan) | Paths by RCD group, or as a feed tree from the sources |
| **Stromlaufplan** (circuit diagram) | One sheet per RCD with symbols and separate N and PE, plus a sheet for surge protection |
| **Stückliste** (bill of materials) | Identical devices combined, with CSV export |
| **Prüfung** (plausibility check) | Open terminals, invalid references, wrong phases, unused outputs |

Every view can be printed from the menu.

### Viewing and editing

- Phones and tablets start in view mode. **Bearbeiten** switches to editing.
- To add a device, pick it from the palette and tap a rail. Move it by dragging with the mouse or with a long press
  on touch.
- Devices measured in TE snap to whole TE, terminal blocks to 0.1 mm and to neighbouring edges. Devices to the right
  move along when space is needed.
- Every device can be resized, in half TE steps or in mm.
- If the session expires, the editor stays open. Pending changes are saved after signing in again, for example in
  another tab.

### Busbars, phases and wiring

- Busbar, start phase and row order are set in the header of each row.
- Unwired breakers take their phase from the busbar. The busbar follows the actual phase order of the 4P RCD, main
  switch or changeover switch to its left.
- **Phasen automatisch ausgleichen** rotates the start phases (L1, L3, L2) and re-attaches wired breakers accordingly.
- Outputs with the wrong phase or no free slot cannot be selected. A 4P RCD, and devices marked as such in the
  catalog, may be fed with rotated phases.
- A device can be fixed to L1, L2, L3 or N, or documented as 3P or "none".
- Main-line tap-off terminals connect a complete outlet set in one step.
- An RCD group is set on the RCD and inherited by every device behind it. The logic plan, circuit diagram and
  neutral-conductor hint follow the group.

### Plans

- Plans can be shared with other users, either for viewing or for editing.
- JSON export and import move plans between installations.
- Each plan keeps a snapshot of the device definitions it uses, so catalog changes never alter existing plans. The
  device properties offer an update when the catalog entry has changed.
- Zoom, viewport, "Zur Auswahl springen" and the rail detail setting are stored per browser, not in the plan.

### Plans from the previous version

Old plans are listed and shown read-only. **Als Kopie übernehmen** converts one into a new plan and leaves the original
untouched. JSON files exported from the previous version can be imported the same way. Device types the catalog does
not know are kept as placeholders without terminals.

## Administration

### Who has access

The identity provider decides who may sign in, for example by assigning the application to users or groups. The app
accepts every user the provider authenticates, unless an admin has blocked them.

### Admins

Admins are the members of `OIDC_ADMIN_GROUP` and users who were granted the role in the app. The first admin always
comes from the group.

The provider has to send the groups claim. Many need an extra scope for that, for example `groups` in `OIDC_SCOPES`.
The group is read at sign-in, so a change there takes effect with the next login.

### User management (`/admin/users`)

- Lists everyone who has signed in, with role, last activity and the names of their plans, but not the content.
- Admins can grant admin rights and block users. Both take effect immediately, also for open sessions.
- The plans and shares of a blocked user are kept.
- Admins from the group can only be changed by other admins from the group.
- Nobody can change their own access. Rights that come from the group can only be removed in the identity provider,
  which also keeps accounts and passwords.

### Device catalog (`/admin`)

- Admins add their own devices: width in TE or mm, inputs, outputs, which input an output passes on, busbar behaviour,
  rotated phases, circuit symbol and placeholder.
- Built-in devices can be hidden or copied as a template, but not edited. Application updates therefore never
  overwrite local changes.

## Operation

### Single instance

Run exactly one instance. SQLite and the in-memory login state do not support several. A restart only aborts logins
that are in progress.

### Backup

Do not simply copy the live SQLite file. Use one of these instead:

- `sqlite3 /data/hv-planer.sqlite ".backup /backup/hv.sqlite"`
- [Litestream](https://litestream.io/)
- volume snapshots

### Health check

`GET /healthz` answers without a login and reports whether the database is reachable.

## Development

| Path | Content |
|---|---|
| `app/` | Interface, Svelte and TypeScript |
| `server/` | API, login and storage, Node.js with Express and the built-in `node:sqlite` |
| `server/src/catalog-builtin.js` | Built-in devices, synced into the database on start |
| `docs/screenshots/` | Images for this README |

For frontend work, start the server as in [Quick start](#quick-start) and run `npm run dev` in `app/`. Vite proxies
`/api` to port 8080.

| Command | Checks |
|---|---|
| `cd server && npm test` | API, catalog, roles, end-to-end OIDC login (against `oidc-provider`), delivery of the app |
| `cd app && npm test` | Plan model, phase and busbar resolution, reports, import of old plans |
| `cd app && npm run check` | Types in the Svelte code |

## Technical details

### Login flow

1. `/login` shows the login page. Its button calls `GET /api/auth/oidc/initiate`, which redirects to the provider
   (Authorization Code with PKCE S256, state and nonce). State, nonce and PKCE verifier are kept in a
   short-lived signed cookie, which binds the flow to the browser that started it.
2. The provider calls `GET /api/auth/oidc/callback` and the server redeems the code.
3. The browser is redirected to `/login?code=…` with a one-time exchange code that is valid for 60 seconds and only in
   the same browser. The login page redeems it via `POST /api/auth/oidc/exchange` and receives the session as an
   HttpOnly cookie.

`GET /api/auth/oidc/config` publicly returns `enabled` and `providerName`. `POST /api/auth/logout` ends the
session, also for copies of the cookie.

### Security

- Signed cookies with `HttpOnly` and `SameSite=Lax`
- CSRF protection: state-changing requests need the `X-HV-Client` header
- Open-redirect protection on login
- Content Security Policy: scripts only from the app itself
- Parameterized SQL

### API and URLs

- `GET /api/plans` returns all plan formats. `?format=legacy` and `?format=v2` filter by format.
- Old `/v2` URLs redirect permanently to the corresponding root URLs.
- The app needs the server for login, storage and catalog. It does not run as a standalone `file://` page.
