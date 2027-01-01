<script lang="ts">
  /** Device list: table on wide screens, cards on narrow ones. */
  import { deviceList } from "../domain/reports";
  import DeviceIcon from "../ui/DeviceIcon.svelte";
  import { editor } from "./editor.svelte";

  let { onopen }: { onopen: (id: string) => void } = $props();
  const rows = $derived(deviceList(editor.plan, editor.wiring).filter((r) => !editor.matches || editor.matches.has(r.id)));
  const selected = $derived(editor.selectedDevice?.id);
  const edit = $derived(editor.editing && editor.canEdit);
</script>

<div class="view">
  {#if rows.length === 0}
    <p class="empty">{editor.plan.devices.length ? "Kein Gerät passt zur Suche." : "Noch keine Geräte im Plan."}</p>
  {:else}
    <table class="table wide">
      <thead>
        <tr><th>Position</th><th class="icon-cell"><span class="sr">Symbol</span></th><th>Gerät</th><th>Phase</th><th>Bezeichnung</th><th>Eingang von</th><th>Ausgang zu</th></tr>
      </thead>
      <tbody>
        {#each rows as r (r.id)}
          <tr class="clickable" class:selected={selected === r.id} onclick={() => onopen(r.id)}>
            <td class="nowrap"><button class="row-link" aria-label="Position {r.position} öffnen" onclick={(e) => { e.stopPropagation(); onopen(r.id); }}>{r.position}</button></td>
            <td class="icon-cell">{#if r.icon}<DeviceIcon icon={r.icon} named />{/if}</td>
            <td>{r.device}<div class="hint">{r.tech}</div></td>
            <td class="nowrap">{r.phase}</td>
            <td class="label-cell">
              {#if edit}
                <input class="input cell-input" value={r.label} placeholder="z. B. Wohnzimmer Steckdosen" aria-label="Bezeichnung {r.position}" onclick={(e) => e.stopPropagation()} oninput={(e) => editor.patch(r.id, { label: e.currentTarget.value }, "label")} />
              {:else}{r.label}{/if}
              {#if r.status === "new"} <span class="badge new">Neu</span>{/if}{#if r.group} <span class="badge">RCD {r.group}</span>{/if}
            </td>
            <td>{r.from}</td>
            <td>{r.to}</td>
          </tr>
        {/each}
      </tbody>
    </table>

    <ul class="cards">
      {#each rows as r (r.id)}
        <li class:selected={selected === r.id}>
          {#if edit}
            <input class="input card-input" value={r.label} placeholder="z. B. Wohnzimmer Steckdosen" aria-label="Bezeichnung {r.position}" oninput={(e) => editor.patch(r.id, { label: e.currentTarget.value }, "label")} />
          {/if}
          <button class:with-input={edit} onclick={() => onopen(r.id)}>
            <span class="head">{#if r.icon}<DeviceIcon icon={r.icon} size={18} named />{/if}<b class="truncate">{edit ? r.device : r.label || r.device}</b><span class="phase">{r.phase}</span></span>
            <span class="hint truncate">{r.position} · {#if edit}{r.tech}{:else}{r.label ? `${r.device} · ` : ""}{r.tech}{/if}</span>
            {#if r.from}<span class="line truncate">← {r.from}</span>{/if}
            {#if r.to}<span class="line truncate">→ {r.to}</span>{/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .view {
    container-type: inline-size;
    height: 100%;
    overflow: auto;
    background: var(--surface);
  }
  .nowrap {
    white-space: nowrap;
  }
  .icon-cell {
    width: 20px;
    padding-inline: 0;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .label-cell {
    min-width: 200px;
  }
  .cell-input {
    min-height: var(--tap);
    margin: -3px 0 2px;
    padding: 0 var(--s2);
    font-size: var(--fs-sm);
  }
  @media (pointer: fine) {
    .cell-input {
      min-height: 30px;
    }
  }
  @media print {
    .cell-input {
      border: 0;
      padding: 0;
    }
  }
  .cards {
    display: none;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .card-input {
    width: calc(100% - 2 * var(--s4));
    margin: var(--s3) var(--s4) 0;
  }
  .cards button {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: var(--s3) var(--s4);
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    text-align: left;
    cursor: pointer;
  }
  .cards button.with-input {
    padding-top: var(--s2);
  }
  .cards li.selected {
    background: var(--accent-soft);
  }
  .head {
    display: flex;
    justify-content: space-between;
    gap: var(--s3);
  }
  .phase {
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }
  .line {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }
  /* Measured on the list itself: beside the properties column it is much narrower than the window. */
  @container (max-width: 840px) {
    .wide {
      display: none;
    }
    .cards {
      display: block;
    }
  }
  @media print {
    .view {
      container-type: normal;
      height: auto;
      overflow: visible;
    }
    .wide {
      display: table;
    }
    .cards {
      display: none;
    }
  }
</style>
