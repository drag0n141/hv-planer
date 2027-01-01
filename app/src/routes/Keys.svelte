<script lang="ts">
  /** Own API keys for the MCP server: create, show once, revoke. */
  import { api, formatDate, type ApiKey } from "../lib/api";
  import AppNav from "../lib/AppNav.svelte";
  import { app } from "../lib/app.svelte";
  import Button from "../lib/ui/Button.svelte";
  import Dialog from "../lib/ui/Dialog.svelte";
  import Menu from "../lib/ui/Menu.svelte";
  import { feedback } from "../lib/ui/feedback.svelte";

  let keys = $state<ApiKey[] | null>(null);
  let failed = $state("");
  let creating = $state(false);
  let saving = $state(false);
  let name = $state("");
  let write = $state(false);
  /** The new key, until its dialog is closed. */
  let fresh = $state<string | null>(null);

  const url = `${location.origin}/mcp`;

  async function load() {
    failed = "";
    try {
      keys = await api.keys();
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
    }
  }
  if (app.me?.mcp) void load();

  function open() {
    name = "";
    write = false;
    creating = true;
  }

  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (saving || !name.trim()) return;
    saving = true;
    try {
      const { key, ...entry } = await api.createKey(name.trim(), !write);
      keys = [entry, ...(keys ?? [])];
      creating = false;
      fresh = key;
    } catch (err) {
      feedback.error(err);
    } finally {
      saving = false;
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(fresh!);
      feedback.toast("Schlüssel kopiert.", "ok");
    } catch {
      feedback.toast("Kopieren nicht möglich. Bitte den Schlüssel markieren und selbst kopieren.", "error");
    }
  }

  async function revoke(k: ApiKey) {
    const text = `Programme mit dem Schlüssel „${k.name}“ verlieren sofort den Zugriff. Das lässt sich nicht rückgängig machen.`;
    if (!(await feedback.confirm("Schlüssel widerrufen", text, { confirmLabel: "Widerrufen", danger: true }))) return;
    try {
      await api.deleteKey(k.id);
      keys = keys!.filter((x) => x.id !== k.id);
      feedback.toast("Schlüssel widerrufen.", "ok");
    } catch (e) {
      feedback.error(e);
    }
  }
</script>

<div class="page">
  <header class="top">
    <Button chrome icon="back" title={app.planId == null ? "Zur Planliste" : "Zurück zum Plan"} label={app.planId == null ? "Pläne" : "Zum Plan"} onclick={() => app.closeArea()} />
    <h1 class="grow truncate">API-Schlüssel</h1>
    <Menu>{#snippet children(run)}<AppNav {run} />{/snippet}</Menu>
  </header>

  {#if !app.me?.mcp}
    <p class="empty">Der MCP-Server ist auf diesem HV-Planer nicht eingeschaltet.</p>
  {:else}
    <main>
      <div><Button variant="primary" icon="plus" label="Neuer Schlüssel" onclick={open} /></div>
      <p class="hint">
        Mit einem Schlüssel greifen KI-Assistenten über den MCP-Server <code>{url}</code> auf den HV-Planer zu. Wer den Schlüssel hat oder ein Gateway nutzt, in dem er
        hinterlegt ist, handelt mit deinen Rechten: mit deinen Plänen{app.me?.admin ? ", geteilten Plänen und dem Gerätekatalog" : " und geteilten Plänen"}.
      </p>

      {#if failed}
        <div class="empty stack">
          <p>{failed}</p>
          <div><Button label="Erneut versuchen" onclick={load} /></div>
        </div>
      {:else if keys == null}
        <p class="empty">Lade …</p>
      {:else}
        <ul class="card">
          {#each keys as k (k.id)}
            <li>
              <div class="info">
                <span class="title"><b class="truncate">{k.name}</b><span class={["badge", !k.read_only && "accent"]}>{k.read_only ? "Nur lesen" : "Lesen und schreiben"}</span></span>
                <span class="hint"><code>{k.hint}</code> · erstellt {formatDate(k.created_at)} · {k.last_used ? `zuletzt benutzt ${formatDate(k.last_used)}` : "noch nicht benutzt"}</span>
              </div>
              <Button variant="danger" label="Widerrufen" aria-label={`Schlüssel ${k.name} widerrufen`} onclick={() => revoke(k)} />
            </li>
          {:else}
            <li class="empty">Noch kein Schlüssel angelegt.</li>
          {/each}
        </ul>
      {/if}
    </main>
  {/if}
</div>

<Dialog open={creating} title="Neuer Schlüssel" size="sm" onclose={() => (creating = false)}>
  <form id="new-key" class="stack" onsubmit={create}>
    <!-- svelte-ignore a11y_autofocus -->
    <label class="field"><span>Name</span><input class="input" maxlength="80" placeholder="z. B. MCP-Gateway" autofocus bind:value={name} /></label>
    <label class="check"><input type="checkbox" bind:checked={write} /> Darf auch schreiben</label>
    <p class="hint">
      {write ? `Pläne anlegen und bearbeiten${app.me?.admin ? " sowie den Gerätekatalog für alle ändern" : ""}.` : "Pläne und Katalog ansehen, aber nichts ändern."}
    </p>
  </form>
  {#snippet footer()}
    <Button label="Abbrechen" onclick={() => (creating = false)} />
    <Button variant="primary" label="Anlegen" type="submit" form="new-key" disabled={saving || !name.trim()} />
  {/snippet}
</Dialog>

<Dialog open={fresh != null} title="Schlüssel angelegt" onclose={() => (fresh = null)}>
  <div class="stack">
    <p>Kopiere den Schlüssel jetzt. Er wird nur dieses eine Mal angezeigt.</p>
    <code class="key">{fresh}</code>
    <p class="hint">Er gehört in den Header <code>X-API-Key</code> oder als Bearer-Token in <code>Authorization</code>.</p>
  </div>
  {#snippet footer()}
    <Button icon="copy" label="Kopieren" onclick={copy} />
    <Button variant="primary" label="Fertig" onclick={() => (fresh = null)} />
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
  ul {
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    overflow: hidden;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s3);
    padding: var(--s3) var(--s4);
  }
  li + li {
    border-top: 1px solid var(--border);
  }
  .info {
    display: grid;
    flex: 1 1 260px;
    gap: 2px;
    min-width: 0;
  }
  .title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s2);
    min-width: 0;
  }
  p {
    margin: 0;
  }
  code {
    font-family: var(--mono);
    overflow-wrap: anywhere;
  }
  .key {
    padding: var(--s3);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    user-select: all;
  }
</style>
