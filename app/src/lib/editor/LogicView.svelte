<script lang="ts">
  /**
   * Logic plan. Default: grouped by RCD group, per RCD the paths to the end device
   * in aligned columns. Alternative: feed tree starting at the sources.
   */
  import { logicGroups, logicTree, type PathNode, type TreeNode } from "../domain/reports";
  import { editor } from "./editor.svelte";

  let { onopen }: { onopen: (id: string) => void } = $props();
  let mode = $state<"groups" | "tree">("groups");

  const lg = $derived(logicGroups(editor.plan, editor.wiring));
  const tree = $derived(logicTree(editor.plan, editor.wiring));
  const empty = $derived(editor.plan.devices.length === 0);

  type Cell = { node: PathNode | null; line: boolean };
  /**
   * The end device moves to the last column so all end points line up. Empty cells only
   * draw a connecting line when a device follows further right.
   */
  const cells = (path: PathNode[], depth: number): Cell[] => {
    const empty = (line: boolean) => Array.from({ length: Math.max(0, depth - path.length) }, () => ({ node: null, line }));
    if (path.length >= depth || path.length < 2) return [...path.map((node) => ({ node, line: true })), ...empty(false)];
    return [...path.slice(0, -1).map((node) => ({ node, line: true })), ...empty(true), { node: path[path.length - 1], line: true }];
  };
</script>

{#snippet chip(n: PathNode)}
  <button class="node role-{n.role}" class:new={n.status === "new"} class:selected={editor.selectedDevice?.id === n.id} onclick={() => onopen(n.id)}>
    <span class="title">
      {#each n.via as c}<span class="cond c-{c}">{c}</span>{/each}
      <b>{n.label}</b>
    </span>
    <span class="hint">{[n.sub, n.pos].filter(Boolean).join(" · ")}</span>
  </button>
{/snippet}

{#snippet rows(paths: PathNode[][], depth: number)}
  <div class="rows" style:--depth={depth}>
    {#each paths as path}
      <div class="path">
        {#each cells(path, depth) as c, i}
          <div class="cell" class:gap={!c.node} class:blank={!c.line} class:first={i === 0}>
            {#if c.node}{@render chip(c.node)}{/if}
          </div>
        {/each}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet node(n: TreeNode)}
  <li>
    <button class="node" class:source={n.source} class:new={n.status === "new"} class:selected={editor.selectedDevice?.id === n.id} disabled={n.source} onclick={() => onopen(n.id)}>
      <span class="title">
        {#each n.via as c}<span class="cond c-{c}">{c}</span>{/each}
        <b>{n.label}</b>
      </span>
      {#if n.sub}<span class="hint">{n.sub}</span>{/if}
    </button>
    {#if n.children.length}
      <ul>{#each n.children as c (c.id)}{@render node(c)}{/each}</ul>
    {/if}
  </li>
{/snippet}

<div class="view">
  <div class="bar no-print">
    <div class="seg" role="group" aria-label="Darstellung">
      <button class:on={mode === "groups"} aria-pressed={mode === "groups"} onclick={() => (mode = "groups")}>Nach RCD-Gruppe</button>
      <button class:on={mode === "tree"} aria-pressed={mode === "tree"} onclick={() => (mode = "tree")}>Ab Quelle</button>
    </div>
  </div>

  {#if empty}
    <p class="empty">Noch keine Elemente vorhanden.</p>
  {:else if mode === "groups"}
    {#each lg.groups as g (g.name)}
      <section class="group">
        <header><strong>RCD-Gruppe {g.name}</strong><span class="note">N gehört vollständig zu RCD {g.name}</span></header>
        {#each g.roots as root (root.rcd.id)}
          <div class="root">
            <div class="root-device">
              {@render chip(root.rcd)}
              {#if root.upstream.length}<p class="hint">Eingang von: {root.upstream.join(" · ")}</p>{/if}
            </div>
            {#if root.paths.length}
              {@render rows(root.paths, lg.depth)}
            {:else}
              <p class="warning">Dieser RCD hat noch keine logisch verbundenen Abgänge.</p>
            {/if}
            <p class="nbar">N-Schiene / Neutralleitergruppe: RCD {g.name} · alle zugehörigen Endstromkreise müssen denselben N-Pfad verwenden.</p>
          </div>
        {:else}
          <p class="warning">Für Gruppe {g.name} wurde kein RCD als Wurzel gefunden. Die zugeordneten Elemente werden nach ihrer logischen Verbindung dargestellt.</p>
          {@render rows(g.loose, lg.depth)}
        {/each}
      </section>
    {/each}
    {#if lg.ungrouped.length}
      <section class="group">
        <header><strong>Nicht zugeordnete Elemente</strong><span class="note">RCD-/N-Gruppe fehlt</span></header>
        {@render rows(lg.ungrouped, lg.depth)}
      </section>
    {/if}
    {#if !lg.groups.length}
      <p class="hint pad">Trage bei einem RCD eine RCD-Gruppe ein (z. B. „A“). Alle Geräte dahinter übernehmen sie automatisch und erscheinen dann unter dieser Gruppe.</p>
    {/if}
  {:else}
    <div class="pad">
      {#if tree.roots.length === 0}
        <p class="empty">Noch keine Verbindungen. Lege unter „Quellen“ eine Einspeisung an und verbinde die Geräte in ihren Eigenschaften.</p>
      {:else}
        <ul class="tree">{#each tree.roots as r (r.id)}{@render node(r)}{/each}</ul>
      {/if}
      {#if tree.loose.length}
        <section class="loose-box">
          <h3>Ohne Verbindung ({tree.loose.length})</h3>
          <div class="loose">
            {#each tree.loose as d (d.id)}
              <button class="node" onclick={() => onopen(d.id)}><b>{d.label || editor.wiring.def(d).label}</b><span class="hint">F{d.field + 1} R{d.row + 1}</span></button>
            {/each}
          </div>
        </section>
      {/if}
    </div>
  {/if}
</div>

<style>
  .view {
    height: 100%;
    overflow: auto;
    background: var(--surface);
  }
  .bar {
    padding: var(--s2) var(--s4);
    border-bottom: 1px solid var(--border);
  }
  .seg {
    display: inline-grid;
    grid-template-columns: 1fr 1fr;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .seg button {
    min-height: var(--tap);
    padding: 0 var(--s3);
    border: 0;
    background: var(--surface);
    font-size: var(--fs-sm);
    font-weight: 550;
    cursor: pointer;
  }
  @media (pointer: fine) {
    .seg button {
      min-height: 34px;
    }
  }
  .seg button:hover:not(.on) {
    background: var(--surface-2);
  }
  .seg button.on {
    background: var(--accent);
    color: var(--on-accent);
  }
  .pad {
    padding: var(--s4);
  }

  /* ---------- by RCD group ---------- */
  .group {
    margin: var(--s4);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  .group > header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s2);
    padding: var(--s2) var(--s4);
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
  }
  .note {
    font-size: var(--fs-xs);
    color: var(--n);
    font-weight: 600;
  }
  .root {
    display: grid;
    gap: var(--s3);
    padding: var(--s3) var(--s4);
  }
  .root + .root {
    border-top: 1px solid var(--border);
  }
  .root-device {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s3);
  }
  .rows {
    display: grid;
    gap: var(--s2);
    padding: var(--s3) var(--s4);
    overflow-x: auto;
  }
  .root .rows {
    padding: 0 0 0 var(--s4);
    border-left: 3px solid var(--border);
  }
  .path {
    display: grid;
    grid-template-columns: repeat(var(--depth), minmax(180px, 280px));
    align-items: center;
  }
  .cell {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 44px;
    padding-left: 22px;
  }
  .cell.first {
    padding-left: 0;
  }
  .cell.blank::before {
    display: none;
  }
  /* Connecting line to the predecessor, with arrow head */
  .cell:not(.first)::before {
    content: "";
    position: absolute;
    left: 0;
    top: 50%;
    width: 20px;
    border-top: 2px solid var(--border-strong);
  }
  .cell.gap::before {
    width: 100%;
  }
  .cell:not(.first):not(.gap)::after {
    content: "";
    position: absolute;
    left: 14px;
    top: calc(50% - 4px);
    border: solid var(--border-strong);
    border-width: 2px 2px 0 0;
    width: 7px;
    height: 7px;
    transform: rotate(45deg);
  }
  .warning {
    padding: var(--s2) var(--s3);
    border-radius: var(--radius);
    background: var(--warn-soft);
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .group > .warning {
    margin: var(--s3) var(--s4) 0;
  }
  .nbar {
    padding: var(--s1) var(--s3);
    border-left: 3px solid var(--n);
    font-size: var(--fs-xs);
    color: var(--text-2);
  }

  /* ---------- Nodes ---------- */
  .node {
    display: inline-grid;
    gap: 1px;
    max-width: 100%;
    min-height: var(--tap);
    padding: var(--s1) var(--s3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }
  @media (pointer: fine) {
    .node {
      min-height: 36px;
    }
  }
  .node:hover:not(:disabled) {
    background: var(--surface-2);
  }
  .node.role-rcd {
    border-color: var(--role-rcd);
    border-width: 2px;
  }
  .node.role-terminal {
    background: var(--surface-3);
  }
  .node.source {
    background: var(--chrome);
    border-color: var(--chrome);
    color: var(--chrome-text);
    cursor: default;
  }
  .node.source .hint {
    color: var(--chrome-text-2);
  }
  .node.new {
    border-color: var(--ok);
    border-style: dashed;
  }
  .node.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s2);
  }

  /* ---------- tree from source ---------- */
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li ul {
    margin-left: 14px;
    padding-left: 14px;
    border-left: 2px solid var(--border);
  }
  li {
    position: relative;
    padding-top: var(--s2);
  }
  li ul > li::before {
    content: "";
    position: absolute;
    left: -14px;
    top: calc(var(--s2) + 18px);
    width: 12px;
    border-top: 2px solid var(--border);
  }
  .loose-box {
    margin-top: var(--s5);
    padding-top: var(--s4);
    border-top: 1px solid var(--border);
  }
  .loose {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s2);
    margin-top: var(--s3);
  }
  @media print {
    .view {
      height: auto;
      overflow: visible;
    }
    .group {
      margin: 0 0 var(--s4);
      break-inside: avoid;
    }
    .rows {
      overflow: visible;
    }
    .path {
      grid-template-columns: repeat(var(--depth), minmax(0, 1fr));
    }
    li {
      break-inside: avoid;
    }
  }
</style>
