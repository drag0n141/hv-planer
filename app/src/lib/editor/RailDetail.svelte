<script lang="ts">
  /**
   * Rail detail view: the row of the current selection enlarged, with a TE ruler
   * and the position of each device. Helps when placing terminal blocks densely and with small corrections.
   */
  import { untrack } from "svelte";
  import { fitAt, usesTE } from "../domain/plan";
  import { TE } from "../domain/types";
  import Button from "../ui/Button.svelte";
  import { editor } from "./editor.svelte";

  const SCALE = 4.2; // Bildschirmpixel je mm
  const RULER = 7;
  const DEV_H = 17;
  const H = RULER + DEV_H + 2;

  const w = $derived(editor.wiring);
  const plan = $derived(editor.plan);
  const target = $derived.by(() => {
    const d = editor.selectedDevice;
    if (d) return { field: d.field, row: d.row };
    return editor.selection?.kind === "rail" ? { field: editor.selection.field, row: editor.selection.row } : null;
  });
  const railW = $derived(plan.board.te * TE);
  const devices = $derived(target ? w.onRail(target.field, target.row) : []);
  const de = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const cut = (s: string, mm: number, size: number, em = 0.55) => {
    const max = Math.max(1, Math.floor(mm / (size * em)));
    return s.length > max ? s.slice(0, Math.max(1, max - 1)) + "…" : s;
  };

  let scroller: HTMLDivElement | undefined = $state();
  let svg: SVGSVGElement | undefined = $state();

  // Scroll to the selected device
  $effect(() => {
    const d = editor.selectedDevice;
    if (!d || !scroller) return;
    const center = (d.x + d.width / 2) * SCALE;
    untrack(() => {
      if (center < scroller!.scrollLeft + 20 || center > scroller!.scrollLeft + scroller!.clientWidth - 20) {
        scroller!.scrollLeft = Math.max(0, center - scroller!.clientWidth / 2);
      }
    });
  });

  // Drag within the row (mouse and pen; on touchscreens the strip scrolls)
  let drag = $state<{ id: string; grab: number; x: number; ok: boolean; moved: boolean } | null>(null);
  const toMM = (e: PointerEvent) => (e.clientX - svg!.getBoundingClientRect().left) / SCALE;

  function down(e: PointerEvent, id: string) {
    editor.selectDevice(id, { focus: false });
    const d = w.devices.get(id);
    if (!d || e.pointerType === "touch" || !editor.canEdit) return;
    try {
      svg!.setPointerCapture(e.pointerId);
    } catch {}
    drag = { id, grab: toMM(e) - d.x, x: d.x, ok: true, moved: false };
  }
  function move(e: PointerEvent) {
    const d = drag && w.devices.get(drag.id);
    if (!drag || !d || !target) return;
    const raw = toMM(e) - drag.grab;
    if (Math.abs(raw - d.x) > 1) drag.moved = true;
    const fit = fitAt(plan, w.def(d), d.width, target.field, target.row, raw, d.id);
    drag.x = fit?.x ?? Math.max(0, Math.min(railW - d.width, raw));
    drag.ok = !!fit;
  }
  function up() {
    const g = drag;
    drag = null;
    if (g?.moved && g.ok && target) editor.move(g.id, target.field, target.row, g.x);
  }

  function deviceKey(e: KeyboardEvent, id: string) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    editor.selectDevice(id, { focus: false });
  }

  function cancel() {
    drag = null;
  }

  function gestures(node: SVGSVGElement) {
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", cancel);
    return {
      destroy() {
        node.removeEventListener("pointermove", move);
        node.removeEventListener("pointerup", up);
        node.removeEventListener("pointercancel", cancel);
      },
    };
  }
</script>

{#if target}
  <section class="detail no-print" class:covered={editor.sheet || !editor.selectedDevice} aria-label="Detailansicht Hutschiene">
    <header>
      <h3 class="grow">Detailansicht · Feld {target.field + 1} · Reihe {target.row + 1}</h3>
      <Button variant="ghost" icon="close" iconOnly label="Detailansicht ausblenden" onclick={() => editor.setShowDetail(false)} />
    </header>
    <div class="scroll" bind:this={scroller}>
      <svg bind:this={svg} width={railW * SCALE} height={H * SCALE} viewBox="0 0 {railW} {H}" role="group" aria-label="Detailansicht Hutschiene" use:gestures>
        <rect class="rail" x="0" y={RULER} width={railW} height={DEV_H} />
        {#each { length: plan.board.te + 1 } as _, i}
          <line class="tick" x1={i * TE} x2={i * TE} y1={RULER - 2.5} y2={RULER + DEV_H} />
          {#if i < plan.board.te}<text class="ruler" x={i * TE + 1} y={RULER - 2.6}>{i + 1}</text>{/if}
        {/each}
        {#each devices as d (d.id)}
          {@const def = w.def(d)}
          {@const sel = editor.selectedDevice?.id === d.id}
          {@const x = drag?.id === d.id ? drag.x : d.x}
          <g class="dev" class:selected={sel} class:new={d.status === "new"} class:bad={drag?.id === d.id && !drag.ok} transform="translate({x} {RULER})" role="button" tabindex="0" aria-label={`${d.label || def.label} auswählen`} onkeydown={(e) => deviceKey(e, d.id)} onpointerdown={(e) => down(e, d.id)}>
            <rect width={d.width} height={DEV_H} rx="0.6" />
            {#if d.width >= 14}
              {@const left = d.icon ? 5 : 0}
              {#if d.icon}<path class="icon" d={d.icon.path} transform="translate(0.9 1.5) scale({4.4 / 24})" />{/if}
              <text class="t1" x={(d.width + left) / 2} y="5">{cut(d.tech, d.width - 1 - left, 2.6)}</text>
              <text class="t2" x={d.width / 2} y="9.6">{cut(d.label || def.label, d.width - 1, 2.8, 0.64)}</text>
              <text class="t3" x={d.width / 2} y="14.4">{usesTE(def) ? `TE ${Math.round(x / TE) + 1}` : `${de(x)} mm`}</text>
            {:else}
              <text class="t2" transform="translate({d.width / 2} {DEV_H - 1.2}) rotate(-90)" dominant-baseline="central" font-size={Math.min(2.8, d.width * 0.5)}>
                {cut(`${d.label || def.label} · ${de(x)}`, DEV_H - 2, Math.min(2.8, d.width * 0.5))}
              </text>
            {/if}
          </g>
        {/each}
      </svg>
    </div>
  </section>
{/if}

<style>
  .detail {
    flex: none;
    border-top: 1px solid var(--border);
    background: var(--surface);
  }
  header {
    display: flex;
    align-items: center;
    padding: 0 var(--s1) 0 var(--s3);
  }
  .scroll {
    overflow-x: auto;
    padding: 0 var(--s3) var(--s2);
    overscroll-behavior-x: contain;
  }
  svg {
    display: block;
    user-select: none;
    -webkit-user-select: none;
  }
  text {
    font-family: var(--font);
    pointer-events: none;
  }
  .rail {
    fill: var(--field-bg);
    stroke: var(--border-strong);
    stroke-width: 0.2;
  }
  .tick {
    stroke: var(--border-strong);
    stroke-width: 0.15;
  }
  .ruler {
    font-size: 2.4px;
    fill: var(--text-3);
  }
  .dev {
    cursor: grab;
  }
  .dev rect {
    fill: var(--device);
    stroke: var(--device-stroke);
    stroke-width: 0.25;
  }
  .dev.new rect {
    stroke: var(--ok);
    stroke-dasharray: 1.2 0.6;
  }
  .dev:focus-visible {
    outline: none;
  }
  .dev.selected rect,
  .dev:focus-visible rect {
    stroke: var(--accent);
    stroke-width: 0.6;
    stroke-dasharray: none;
  }
  .dev.bad rect {
    stroke: var(--danger);
    fill: var(--danger-soft);
  }
  .icon {
    fill: var(--device-text);
  }
  .t1,
  .t2,
  .t3 {
    text-anchor: middle;
    fill: var(--device-text);
  }
  .t1 {
    font-size: 2.6px;
    fill: var(--text-2);
  }
  .t2 {
    font-size: 2.8px;
    font-weight: 650;
  }
  .t3 {
    font-size: 2.4px;
    fill: var(--text-3);
  }
  g .t2[transform] {
    text-anchor: start;
  }
  /* Tablets: the opened properties would lie on top of it */
  @media (max-width: 1099px) {
    .covered {
      display: none;
    }
  }
  /* On phones zooming the cabinet replaces the detail view */
  @media (max-width: 699px), (max-height: 520px) {
    .detail {
      display: none;
    }
  }
</style>
