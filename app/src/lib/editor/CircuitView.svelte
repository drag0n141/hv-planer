<script lang="ts">
  /**
   * Circuit diagram, potential-oriented. One sheet per RCD: busbars L1/L2/L3/N/PE at the top,
   * the RCD feeds its own outgoing busbars, below one column per circuit with symbols.
   * N is routed via the RCD, PE independently of it. Plus a sheet for the
   * surge protection and one for circuits without an RCD.
   */
  import { circuitSheets, circuits, type CircuitSheet, type PathNode, type SheetColumn } from "../domain/reports";
  import type { Conductor, SymbolKind } from "../domain/types";
  import { editor } from "./editor.svelte";

  let { onopen }: { onopen: (id: string) => void } = $props();

  const sheets = $derived(circuitSheets(editor.plan, editor.wiring));
  const list = $derived(circuits(editor.plan, editor.wiring));

  const COLOR: Record<Conductor, string> = { L1: "var(--l1)", L2: "var(--l2)", L3: "var(--l3)", N: "var(--n)", PE: "var(--pe)" };
  const col = (c: Conductor | null | undefined) => (c ? COLOR[c] : "var(--unknown)");
  const BUS: Conductor[] = ["L1", "L2", "L3", "N", "PE"];
  const busY = (c: Conductor) => 8 + BUS.indexOf(c) * 7;

  const X0 = 14;
  const RCD_X = 20;
  const RCD_W = 42;
  const RCD_Y = 48;
  const RCD_H = 26;
  const SUB_Y = [86, 92, 98]; // outgoing busbars behind the RCD
  const SUB_N = 104;
  const BOX_H = 24;
  const PITCH = 31;
  const GAP = 8;
  const SCALE = 2.7;

  interface Placed {
    c: SheetColumn;
    x: number;
    triple: boolean;
    boxW: number;
    /** x positions of the line conductors, of N and PE. */
    lx: number[];
    nx: number;
    px: number;
    cells: { label: string; x: number; w: number; color: string }[];
  }

  interface Layout {
    sheet: CircuitSheet;
    width: number;
    height: number;
    top: number;
    endY: number;
    cols: Placed[];
    /** RCD poles: x position and applied conductor. */
    poles: { x: number; c: Conductor | null }[];
    nPole: number | null;
  }

  function layout(sheet: CircuitSheet): Layout {
    const hasRcd = sheet.kind === "rcd";
    const top = hasRcd ? 114 : 50;
    const poles = hasRcd
      ? sheet.rcdLines.map((c, i, all) => ({ x: RCD_X + (all.length >= 3 ? 6 + i * 7 : 10), c: c ?? (all.length >= 3 ? (BUS[i] as Conductor) : null) }))
      : [];
    const nPole = hasRcd && sheet.rcdHasN ? RCD_X + (poles.length >= 3 ? 27 : 24) : null;
    let x = hasRcd ? RCD_X + RCD_W + 12 : X0 + 8;
    const cols: Placed[] = sheet.columns.map((c) => {
      const triple = c.lines.length >= 3;
      const boxW = triple ? 63 : 43;
      const lx = triple ? [x + 10.5, x + 31.5, x + 52.5] : [x + 21.5];
      const nx = x + boxW + 4;
      const px = x + boxW + 12;
      const cells = triple
        ? c.lines.map((l, i) => ({ label: l ?? `L${i + 1}`, x: x + i * 21, w: 21, color: col(l) }))
        : [{ label: c.lines[0] ?? "L", x, w: boxW, color: col(c.lines[0]) }];
      cells.push({ label: "N", x: x + boxW, w: 8, color: COLOR.N }, { label: "PE", x: x + boxW + 8, w: 8, color: COLOR.PE });
      const placed = { c, x, triple, boxW, lx, nx, px, cells };
      x += boxW + 16 + GAP;
      return placed;
    });
    const depth = Math.max(0, ...sheet.columns.map((c) => c.middle.length));
    const endY = top + (1 + depth) * PITCH + 2;
    const names = sheet.kind === "spd" ? 0 : Math.max(1, ...sheet.columns.map((c) => c.ends.filter(Boolean).length));
    return {
      sheet,
      width: Math.max(x + 4, 210),
      height: sheet.kind === "spd" ? top + BOX_H + 10 : endY + 11 + names * 5 + 4,
      top,
      endY,
      cols,
      poles,
      nPole,
    };
  }

  const layouts = $derived(sheets.map(layout));

  /** Busbar a line conductor of a column branches off from. */
  function tapY(l: Layout, c: Conductor | null): number {
    if (l.sheet.kind !== "rcd") return busY(c && c !== "N" && c !== "PE" ? c : "L1");
    const i = l.poles.findIndex((p) => p.c === c);
    return SUB_Y[i >= 0 ? i : 0];
  }
  const cut = (s: string, w: number, size: number, em = 0.54) => {
    const max = Math.max(2, Math.floor(w / (size * em)));
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
  };
  const endNames = (c: SheetColumn) => c.ends.filter((e): e is PathNode => !!e);

  function openOnKey(e: KeyboardEvent, id: string) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    onopen(id);
  }
</script>

{#snippet symbol(kind: SymbolKind)}
  <g class="sym">
    {#if kind === "breaker" || kind === "rcd" || kind === "rcbo" || kind === "switch" || kind === "contactor" || kind === "changeover"}
      <path d="M5.5 0V5.5M5.5 13V18M5.5 13L2.4 6.4" />
      {#if kind === "breaker" || kind === "rcbo"}<path d="M4.3 4.3l2.4 2.4M6.7 4.3L4.3 6.7" />{/if}
      {#if kind === "rcd" || kind === "rcbo"}<ellipse cx="5.5" cy="15.4" rx="3.3" ry="1.5" />{/if}
      {#if kind === "contactor"}<path d="M4 5.5a1.5 1.5 0 003 0" />{/if}
      {#if kind === "changeover"}<path d="M8.2 0V5.5" />{/if}
    {:else if kind === "fuse"}
      <path d="M5.5 0V18" /><rect x="3.4" y="4" width="4.2" height="10" />
    {:else if kind === "terminal"}
      <path d="M5.5 0V6.4M5.5 11.6V18" /><circle cx="5.5" cy="9" r="2.6" />
    {:else if kind === "spd"}
      <path d="M5.5 0V4M5.5 14V18M5.5 5.5V8M5.5 12.5V10M4.4 7l1.1 1.2L6.6 7M4.4 11l1.1-1.2L6.6 11" /><rect x="2.6" y="4" width="5.8" height="10" />
    {:else if kind === "meter"}
      <path d="M5.5 0V4.6M5.5 13.4V18" /><circle cx="5.5" cy="9" r="4.4" /><text class="sym-text" x="5.5" y="10.1">Wh</text>
    {:else if kind === "relay"}
      <path d="M5.5 0V5M5.5 13V18M2 13L9 5" /><rect x="2" y="5" width="7" height="8" />
    {:else if kind === "supply"}
      <path d="M5.5 0V5M3.6 8h3.8M3.6 10.2h3.8" /><rect x="2" y="5" width="7" height="8" />
    {:else if kind === "distribution"}
      <path d="M5.5 0V18M5.5 9L2 14M5.5 9L9 14" /><circle class="dot" cx="5.5" cy="9" r="1" />
    {:else}
      <path d="M5.5 0V5M5.5 13V18" /><rect x="2" y="5" width="7" height="8" />
    {/if}
  </g>
{/snippet}

{#snippet box(n: PathNode, x: number, y: number, w: number, extra: string)}
  <g class="box role-{n.role}" class:new={n.status === "new"} class:selected={editor.selectedDevice?.id === n.id} transform="translate({x} {y})" role="button" tabindex="0" aria-label={`${n.label} öffnen`} onkeydown={(e) => openOnKey(e, n.id)} onclick={() => onopen(n.id)}>
    <title>{n.label} · {n.sub}</title>
    <rect width={w} height={BOX_H} rx="1.5" />
    <g transform="translate(1.5 3)">{@render symbol(n.symbol)}</g>
    <text class="b-name" x="14" y="8">{cut(n.label, w - 15, 3.6, 0.64)}</text>
    <text class="b-sub" x="14" y="13.4">{cut(n.sub, w - 15, 3)}</text>
    <text class="b-meta" x="14" y="19">{n.pos}{extra ? ` · ${extra}` : ""}</text>
  </g>
{/snippet}

<div class="view">
  {#if layouts.length === 0}
    <p class="empty">Noch keine Stromkreise. Verbinde einen RCD mit seinen Abgängen oder setze die Abgänge auf seine Stromschiene.</p>
  {/if}

  {#each layouts as l (l.sheet.kind + (l.sheet.rcd?.id ?? ""))}
    <section class="sheet">
      <header>
        <strong>{l.sheet.title}</strong>
        <span class="hint">{l.sheet.subtitle}{l.sheet.upstream.length ? ` · Eingang von: ${l.sheet.upstream.join(" · ")}` : ""}</span>
      </header>
      <div class="scroll">
        <svg viewBox="0 0 {l.width} {l.height}" style:width="{l.width * SCALE}px" role="group" aria-label="Stromlaufplan {l.sheet.title}">
          {#each BUS as b}
            <line class="bus" x1={X0} x2={l.width - 3} y1={busY(b)} y2={busY(b)} stroke={COLOR[b]} stroke-dasharray={b === "PE" ? "4 2" : undefined} />
            <text class="bus-label" x="1" y={busY(b) + 1.6}>{b}</text>
          {/each}

          {#if l.sheet.kind === "rcd" && l.sheet.rcd}
            <!-- Feed of the RCD and its outgoing busbars -->
            {#each l.poles as p, i}
              <circle cx={p.x} cy={busY(p.c ?? "L1")} r="1.1" fill={col(p.c)} />
              <path class="wire" d="M{p.x} {busY(p.c ?? 'L1')}V{SUB_Y[i]}H{l.width - 3}" stroke={col(p.c)} />
            {/each}
            {#if l.nPole != null}
              <circle cx={l.nPole} cy={busY("N")} r="1.1" fill={COLOR.N} />
              <path class="wire" d="M{l.nPole} {busY('N')}V{SUB_N}H{l.width - 3}" stroke={COLOR.N} />
            {/if}
            {@render box(l.sheet.rcd, RCD_X, RCD_Y, RCD_W, "")}
          {/if}

          {#each l.cols as p (p.c.first.id + (p.c.ends[0]?.id ?? ""))}
            {#if l.sheet.kind === "spd"}
              <!-- Surge protection: parallel to the busbars -->
              {#each ["L1", "L2", "L3", "N"] as const as b, i}
                <circle cx={p.x + 5 + i * 7} cy={busY(b)} r="1" fill={COLOR[b]} />
                <path class="wire" d="M{p.x + 5 + i * 7} {busY(b)}V{l.top}" stroke={COLOR[b]} />
              {/each}
              <circle cx={p.px} cy={busY("PE")} r="1" fill={COLOR.PE} />
              <path class="wire" stroke-dasharray="3 1.5" d="M{p.px} {busY('PE')}V{l.top + BOX_H / 2}H{p.x + p.boxW}" stroke={COLOR.PE} />
              {@render box(p.c.first, p.x, l.top, p.boxW, "")}
            {:else}
              <!-- Line conductors -->
              {#each p.c.lines as line, i}
                <circle cx={p.lx[i]} cy={tapY(l, line)} r="1.1" fill={col(line)} />
                <path class="wire" d="M{p.lx[i]} {tapY(l, line)}V{l.endY}" stroke={col(line)} />
              {/each}
              <!-- N via the RCD, PE independent -->
              {@const nFrom = l.nPole != null ? SUB_N : busY("N")}
              <circle cx={p.nx} cy={nFrom} r="1.1" fill={COLOR.N} />
              <path class="wire" d="M{p.nx} {nFrom}V{l.endY}" stroke={COLOR.N} />
              <circle cx={p.px} cy={busY("PE")} r="1.1" fill={COLOR.PE} />
              <path class="wire" stroke-dasharray="3 1.5" d="M{p.px} {busY('PE')}V{l.endY}" stroke={COLOR.PE} />

              {@render box(p.c.first, p.x, l.top, p.boxW, p.triple ? "3P" : (p.c.lines[0] ?? ""))}
              {#each p.c.middle as m, i (m.id)}
                {@render box(m, p.x, l.top + (i + 1) * PITCH, p.boxW, "")}
              {/each}

              <!-- End terminal with separate potentials -->
              {#each p.cells as cell}
                <rect class="cell" x={cell.x} y={l.endY} width={cell.w} height="9" style:--c={cell.color} />
                <text class="cell-text" x={cell.x + cell.w / 2} y={l.endY + 6.2}>{cell.label}</text>
              {/each}
              {#each endNames(p.c) as e, i (e.id)}
                <text class="end-name" class:selected={editor.selectedDevice?.id === e.id} x={p.x} y={l.endY + 14.5 + i * 5} role="button" tabindex="0" aria-label={`${e.label} öffnen`} onkeydown={(event) => openOnKey(event, e.id)} onclick={() => onopen(e.id)}>{cut(`${e.label}${e.sub ? ` · ${e.sub}` : ""}`, p.boxW + 16, 3.4)}</text>
              {:else}
                <text class="end-name none" x={p.x} y={l.endY + 14.5}>Abgang</text>
              {/each}
            {/if}
          {/each}
        </svg>
      </div>
      {#if l.sheet.note}<p class="note">{l.sheet.note}</p>{/if}
    </section>
  {/each}

  {#if list.length}
    <section class="sheet">
      <header><strong>Stromkreise</strong><span class="hint">alle Endgeräte mit Pfad und Herkunft von N und PE</span></header>
      <div class="table-scroll">
        <table class="table">
          <thead><tr><th class="num">Nr.</th><th>Stromkreis</th><th>Leiter</th><th>Pfad</th><th>N über</th><th>PE über</th></tr></thead>
          <tbody>
            {#each list as c (c.deviceId)}
              <tr class="clickable" onclick={() => onopen(c.deviceId)}>
                <td class="num"><button class="row-link" aria-label="Stromkreis {c.nr} öffnen" onclick={(e) => { e.stopPropagation(); onopen(c.deviceId); }}>{c.nr}</button></td>
                <td><b>{c.label}</b>{#if c.group}<div class="hint">RCD {c.group}</div>{/if}</td>
                <td><span class="row">{#each c.lines as l}<span class="cond c-{l}">{l}</span>{:else}–{/each}</span></td>
                <td>{c.steps.slice(0, -1).map((s) => s.label).join(" → ") || "–"}</td>
                <td>{c.neutral || "–"}</td>
                <td>{c.earth || "–"}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>
  {/if}
</div>

<style>
  .view {
    height: 100%;
    overflow: auto;
    background: var(--surface);
  }
  .sheet {
    margin: var(--s4);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  .sheet > header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--s2) var(--s4);
    padding: var(--s2) var(--s4);
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
  }
  .scroll {
    overflow-x: auto;
    padding: var(--s3) var(--s4);
  }
  .note {
    padding: var(--s2) var(--s4);
    border-top: 1px solid var(--border);
    font-size: var(--fs-xs);
    color: var(--text-2);
  }
  svg {
    display: block;
    max-width: none;
    height: auto;
  }
  text {
    font-family: var(--font);
    pointer-events: none;
  }
  .bus {
    stroke-width: 1.1;
  }
  .bus-label {
    font-size: 4.2px;
    font-weight: 650;
    fill: var(--text-2);
  }
  .wire {
    fill: none;
    stroke-width: 0.8;
  }
  .box {
    cursor: pointer;
  }
  .box > rect {
    fill: var(--surface);
    stroke: var(--device-stroke);
    stroke-width: 0.45;
  }
  .box.role-rcd > rect {
    stroke: var(--role-rcd);
    stroke-width: 0.9;
  }
  .box.role-spd > rect {
    stroke: var(--role-spd);
    stroke-width: 0.9;
  }
  .box.new > rect {
    stroke: var(--ok);
    stroke-dasharray: 2 1;
  }
  .box:hover > rect,
  .box.selected > rect,
  .box:focus-visible > rect {
    stroke: var(--accent);
    stroke-width: 0.9;
    stroke-dasharray: none;
  }
  .box:focus-visible {
    outline: none;
  }
  .sym {
    fill: none;
    stroke: var(--text);
    stroke-width: 0.55;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .sym rect,
  .sym circle,
  .sym ellipse {
    fill: var(--surface);
  }
  .sym .dot {
    fill: var(--text);
  }
  .sym-text {
    font-size: 3px;
    text-anchor: middle;
    fill: var(--text);
    stroke: none;
  }
  .b-name {
    font-size: 3.6px;
    font-weight: 650;
    fill: var(--text);
  }
  .b-sub {
    font-size: 3px;
    fill: var(--text-2);
  }
  .b-meta {
    font-size: 2.8px;
    fill: var(--text-3);
  }
  .cell {
    fill: var(--surface-3);
    stroke: var(--c);
    stroke-width: 0.7;
  }
  .cell-text {
    font-size: 3.4px;
    font-weight: 650;
    text-anchor: middle;
    fill: var(--text);
  }
  .end-name {
    font-size: 3.4px;
    font-weight: 600;
    fill: var(--text);
    pointer-events: auto;
    cursor: pointer;
  }
  .end-name.none {
    font-weight: 400;
    fill: var(--text-3);
    cursor: default;
    pointer-events: none;
  }
  .end-name.selected,
  .end-name:hover,
  .end-name:focus-visible {
    fill: var(--accent);
  }
  .end-name:focus-visible {
    outline: none;
    text-decoration: underline;
  }
  .table-scroll {
    overflow-x: auto;
  }
  .table-scroll .table {
    min-width: 640px;
  }
  @media print {
    .view {
      height: auto;
      overflow: visible;
    }
    .sheet {
      margin: 0 0 var(--s4);
      break-inside: avoid;
    }
    .scroll,
    .table-scroll {
      overflow: visible;
      padding: var(--s2) 0;
    }
    svg {
      width: 100% !important;
    }
    tr {
      break-inside: avoid;
    }
  }
</style>
