<script lang="ts">
  /** User management (admins only): who uses the app, roles, blocking, plans per user. */
  import { api, formatDate, type Account, type OwnedPlan } from "../lib/api";
  import AppNav from "../lib/AppNav.svelte";
  import { app } from "../lib/app.svelte";
  import Button from "../lib/ui/Button.svelte";
  import Dialog from "../lib/ui/Dialog.svelte";
  import Menu from "../lib/ui/Menu.svelte";
  import { count } from "../lib/domain/plan";
  import { feedback } from "../lib/ui/feedback.svelte";

  let users = $state<Account[] | null>(null);
  let failed = $state("");
  let q = $state("");
  let filter = $state<"all" | "admin" | "blocked">("all");
  let openSub = $state<string | null>(null);
  let plans = $state<OwnedPlan[] | null>(null);
  let saving = $state(false);

  async function load() {
    failed = "";
    try {
      users = await api.accounts();
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
    }
  }
  if (app.me?.admin) void load();

  const shown = $derived.by(() => {
    const needle = q.trim().toLocaleLowerCase("de");
    return (users ?? []).filter(
      (u) =>
        (filter === "all" || (filter === "admin" ? u.admin : u.blocked)) &&
        (!needle || `${u.name} ${u.email}`.toLocaleLowerCase("de").includes(needle)),
    );
  });
  const selected = $derived(users?.find((u) => u.sub === openSub) ?? null);
  const isMe = $derived(selected?.sub === app.me?.sub);

  /** Same rule as on the server: admins from the group can only be changed by other admins from the group. */
  const locked = $derived(selected?.group_admin === true && !app.me?.group_admin);

  const lastSeen = (u: Account) => (u.last_seen ? `zuletzt aktiv ${formatDate(u.last_seen)}` : "noch nicht wieder angemeldet");

  async function show(u: Account) {
    openSub = u.sub;
    plans = null;
    try {
      const list = await api.accountPlans(u.sub);
      if (openSub === u.sub) plans = list;
    } catch (e) {
      feedback.error(e);
    }
  }

  async function update(u: Account, change: { admin?: boolean; blocked?: boolean }, done: string) {
    saving = true;
    try {
      const next = await api.updateAccount(u.sub, change);
      users = users!.map((x) => (x.sub === next.sub ? next : x));
      feedback.toast(done, "ok");
    } catch (e) {
      feedback.error(e);
    } finally {
      saving = false;
    }
  }

  async function toggleAdmin(u: Account) {
    if (u.local_admin) return update(u, { admin: false }, "Administratorrechte entzogen.");
    const text = `„${u.name}“ darf dann den Gerätekatalog pflegen und Benutzer verwalten.`;
    if (await feedback.confirm("Zum Administrator machen", text, { confirmLabel: "Rechte geben" })) await update(u, { admin: true }, "Administratorrechte vergeben.");
  }

  async function toggleBlocked(u: Account) {
    if (u.blocked) return update(u, { blocked: false }, "Benutzer entsperrt.");
    const text = `„${u.name}“ verliert sofort den Zugriff, auch in offenen Sitzungen. Pläne und Freigaben bleiben erhalten.`;
    if (await feedback.confirm("Benutzer sperren", text, { confirmLabel: "Sperren", danger: true })) await update(u, { blocked: true }, "Benutzer gesperrt.");
  }
</script>

{#snippet badges(u: Account)}
  {#if u.sub === app.me?.sub}<span class="badge">Du</span>{/if}
  {#if u.admin}<span class="badge accent">Administrator</span>{/if}
  {#if u.blocked}<span class="badge error">Gesperrt</span>{/if}
{/snippet}

<div class="page">
  <header class="top">
    <Button chrome icon="back" title={app.planId == null ? "Zur Planliste" : "Zurück zum Plan"} label={app.planId == null ? "Pläne" : "Zum Plan"} onclick={() => app.closeArea()} />
    <h1 class="grow truncate">Benutzer</h1>
    <Menu>{#snippet children(run)}<AppNav {run} />{/snippet}</Menu>
  </header>

  {#if !app.me?.admin}
    <p class="empty">Benutzer können nur von Administratoren verwaltet werden.</p>
  {:else}
    <main>
      <div class="actions">
        <input class="input grow" type="search" placeholder="Name oder E-Mail suchen" aria-label="Benutzer suchen" bind:value={q} />
        <select class="select" aria-label="Benutzer filtern" bind:value={filter}>
          <option value="all">Alle Benutzer</option>
          <option value="admin">Administratoren</option>
          <option value="blocked">Gesperrte</option>
        </select>
      </div>
      <p class="hint">Hier erscheint jeder, der sich schon einmal angemeldet hat. Neue Konten und Passwörter verwaltest du beim Anmeldedienst.</p>

      {#if failed}
        <div class="empty stack">
          <p>{failed}</p>
          <div><Button label="Erneut versuchen" onclick={load} /></div>
        </div>
      {:else if users == null}
        <p class="empty">Lade …</p>
      {:else}
        <ul class="card">
          {#each shown as u (u.sub)}
            <li>
              <button class="open" onclick={() => show(u)}>
                <span class="title"><b class="truncate">{u.name}</b>{@render badges(u)}</span>
                <span class="hint truncate">{u.email ? `${u.email} · ` : ""}{count(u.plan_count, "Plan", "Pläne")} · {lastSeen(u)}</span>
              </button>
            </li>
          {:else}
            <li class="empty">Kein Benutzer gefunden.</li>
          {/each}
        </ul>
      {/if}
    </main>
  {/if}
</div>

<Dialog open={selected != null} title={selected?.name ?? ""} onclose={() => (openSub = null)}>
  {#if selected}
    <div class="stack">
      {#if isMe || selected.admin || selected.blocked}<div class="row wrap">{@render badges(selected)}</div>{/if}
      <dl>
        <dt>E-Mail</dt><dd>{selected.email || "unbekannt"}</dd>
        <dt>Zuletzt aktiv</dt><dd>{selected.last_seen ? formatDate(selected.last_seen) : "unbekannt"}</dd>
        {#if selected.created_at}<dt>Dabei seit</dt><dd>{formatDate(selected.created_at)}</dd>{/if}
        <dt>Freigaben erhalten</dt><dd>{count(selected.shared_count, "Plan", "Pläne")}</dd>
      </dl>

      <h3>Eigene Pläne ({selected.plan_count})</h3>
      {#if plans == null}
        <p class="hint">Lade …</p>
      {:else}
        <ul class="plans">
          {#each plans as p (p.id)}
            <li>
              <b class="truncate">{p.name}</b>
              <span class="hint">Geändert {formatDate(p.updated_at)}{p.share_count ? ` · geteilt mit ${p.share_count}` : ""}</span>
            </li>
          {:else}
            <li class="hint">Keine eigenen Pläne.</li>
          {/each}
        </ul>
      {/if}

      {#if isMe}
        <p class="hint">Deinen eigenen Zugang kannst du nicht ändern.</p>
      {:else if locked}
        <p class="hint">Dieser Zugang gehört zur Administratorgruppe beim Anmeldedienst. Nur Administratoren aus dieser Gruppe können ihn ändern.</p>
      {:else if selected.group_admin}
        <p class="hint">Die Administratorrechte kommen aus der Gruppe beim Anmeldedienst und lassen sich nur dort entziehen.</p>
      {/if}
    </div>
  {/if}
  {#snippet footer()}
    {#if selected && !isMe && !locked}
      {#if selected.local_admin || !selected.group_admin}
        <Button label={selected.local_admin ? (selected.group_admin ? "Zusätzliche Adminrechte entziehen" : "Adminrechte entziehen") : "Zum Administrator machen"} disabled={saving} onclick={() => toggleAdmin(selected!)} />
      {/if}
      <Button variant={selected.blocked ? "primary" : "danger"} label={selected.blocked ? "Entsperren" : "Sperren"} disabled={saving} onclick={() => toggleBlocked(selected!)} />
    {:else}
      <Button label="Schließen" onclick={() => (openSub = null)} />
    {/if}
  {/snippet}
</Dialog>

<style>
  .page {
    min-height: 100dvh;
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding: var(--s2);
    padding-top: max(var(--s2), env(safe-area-inset-top));
    background: var(--chrome);
    color: var(--chrome-text);
  }
  main {
    display: grid;
    gap: var(--s4);
    width: min(100%, 860px);
    margin: 0 auto;
    padding: var(--s4);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s2);
  }
  .actions .input {
    min-width: 220px;
  }
  .actions .select {
    width: auto;
  }
  ul {
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow: hidden;
  }
  li + li {
    border-top: 1px solid var(--border);
  }
  .open {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: var(--s3) var(--s4);
    border: 0;
    background: none;
    text-align: left;
    cursor: pointer;
  }
  .open:hover {
    background: var(--surface-2);
  }
  .open:focus-visible {
    outline-offset: -2px;
  }
  .title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s2);
    min-width: 0;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--s1) var(--s4);
    margin: 0;
    font-size: var(--fs-md);
  }
  dt {
    color: var(--text-2);
  }
  dd {
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }
  .plans li {
    display: grid;
    padding: var(--s2) 0;
  }
</style>
