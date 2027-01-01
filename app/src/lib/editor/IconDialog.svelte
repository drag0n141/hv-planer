<script lang="ts">
  /** Icon choice for a device: usual loads first, everything else by search. */
  import { COMMON_ICONS, findIcon, iconLabel, searchIcons, toDeviceIcon, type IconLibrary } from "../domain/icons";
  import type { DeviceIcon } from "../domain/types";
  import Button from "../ui/Button.svelte";
  import DeviceIconView from "../ui/DeviceIcon.svelte";
  import Dialog from "../ui/Dialog.svelte";

  let { open, current, onpick, onclose }: { open: boolean; current: DeviceIcon | undefined; onpick: (icon: DeviceIcon | undefined) => void; onclose: () => void } = $props();

  const PAGE = 120;
  let library = $state.raw<IconLibrary | null>(null);
  let failed = $state(false);
  let query = $state("");
  let shown = $state(PAGE);

  $effect(() => {
    if (!open) return;
    query = "";
    shown = PAGE;
    void load();
  });

  /** Large, so it is only fetched when somebody chooses an icon. */
  async function load() {
    failed = false;
    try {
      library ??= (await import("virtual:icon-library")).default;
    } catch {
      failed = true;
    }
  }

  const results = $derived.by(() => {
    if (!library) return [];
    const lib = library;
    return query.trim() ? searchIcons(lib, query) : Object.keys(COMMON_ICONS).map((name) => findIcon(lib, name)).filter((i) => i != null);
  });
</script>

<Dialog {open} title="Symbol wählen" {onclose}>
  <div class="stack choice">
    <input class="input" type="search" placeholder="Suchen, z. B. Licht, Pumpe, Sauna" aria-label="Symbol suchen" value={query} oninput={(e) => { query = e.currentTarget.value; shown = PAGE; }} />
    {#if failed}
      <p>Die Symbole konnten nicht geladen werden. Bitte die Seite neu laden.</p>
    {:else if !library}
      <p class="hint" role="status">Symbole werden geladen …</p>
    {:else}
      <p class="hint" role="status">{query.trim() ? (results.length ? `${results.length.toLocaleString("de-DE")} Treffer` : "Nichts gefunden. Die Suche kennt viele deutsche und alle englischen Begriffe.") : `Häufig verwendet. Über die Suche stehen ${library.length.toLocaleString("de-DE")} Symbole bereit.`}</p>
      <ul>
        {#each results.slice(0, shown) as r (r[0])}
          <li>
            <button class:on={current?.name === r[0]} aria-pressed={current?.name === r[0]} title={iconLabel(r[0])} onclick={() => onpick(toDeviceIcon(r))}>
              <DeviceIconView icon={toDeviceIcon(r)} size={28} />
              <span>{iconLabel(r[0])}</span>
            </button>
          </li>
        {/each}
      </ul>
      {#if results.length > shown}<div><Button label="Mehr anzeigen" onclick={() => (shown += PAGE)} /></div>{/if}
    {/if}
  </div>
  {#snippet footer()}
    {#if current}<Button icon="trash" label="Symbol entfernen" onclick={() => onpick(undefined)} />{/if}
    <Button label="Abbrechen" onclick={onclose} />
  {/snippet}
</Dialog>

<style>
  /* Keeps the dialog in place while the number of results changes. */
  .choice {
    align-content: start;
    min-height: min(56vh, 520px);
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
    gap: var(--s1);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li button {
    display: grid;
    justify-items: center;
    align-content: start;
    gap: var(--s1);
    width: 100%;
    height: 100%;
    min-height: 72px;
    padding: var(--s2) var(--s1);
    border: 1px solid transparent;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font-size: 11px;
    line-height: 1.25;
    text-align: center;
    overflow-wrap: anywhere;
    hyphens: auto;
    cursor: pointer;
  }
  li button:hover {
    background: var(--surface-3);
  }
  li button.on {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
</style>
