<script lang="ts">
  /**
   * Cabinet view as SVG. All dimensions are millimetres; the drawing scales to
   * any screen size via the viewBox (pan, zoom, pinch).
   */
  import { untrack } from "svelte";
  import { iconLabel } from "../domain/icons";
  import { count, fitAt, railUsage, widthText } from "../domain/plan";
  import { PHASES, TE, defWidthMM, railConfig, type Conductor, type Device, type DeviceDef, type RailConfig } from "../domain/types";
  import Button from "../ui/Button.svelte";
  import { editor } from "./editor.svelte";

  const PAD = 10;
  const LABEL_W = 0;
  const GAP = 18;
  const HEAD = 14;
  const ROW_H = 110;
  /** Header of every row: name, busbar, start phase, row swap, usage. */
  const ROW_TOP = 21;
  const DEV_H = 72;
  const BAR_Y = DEV_H + 3;
  const BAR_H = 5;
  const MARGIN = 8;

  const plan = $derived(editor.plan);
  const w = $derived(editor.wiring);
  const railW = $derived(plan.board.te * TE);
  const fieldW = $derived(LABEL_W + 2 * PAD + railW);
  const totalW = $derived(plan.board.fields * fieldW + (plan.board.fields - 1) * GAP);
  const totalH = $derived(HEAD + plan.board.rows * ROW_H + PAD / 2);

  const fieldX = (f: number) => f * (fieldW + GAP);
  const railX = (f: number) => fieldX(f) + PAD + LABEL_W;
  const railY = (r: number) => HEAD + r * ROW_H + ROW_TOP;

  // ---------- View ----------
  let host: HTMLDivElement | undefined = $state();
  let svg: SVGSVGElement | undefined = $state();
  let cw = $state(800);
  let ch = $state(500);
  let vb = $state({ x: 0, y: 0, w: 800, h: 500 });
  let fitted = $state(false);
  let printing = $state(false);

  const scale = $derived(cw / vb.w); // Bildschirmpixel je mm

  // Remember zoom and viewport per plan in the browser
  const viewKey = $derived(editor.meta ? `hv2:view:${editor.meta.id}` : "");
  function restoreView(): boolean {
    try {
      const v = JSON.parse(localStorage.getItem(viewKey) ?? "null");
      if (!v || !(v.s > 0.05 && v.s < 40) || !Number.isFinite(v.cx) || !Number.isFinite(v.cy)) return false;
      const vw = cw / v.s;
      const vh = ch / v.s;
      vb = { x: v.cx - vw / 2, y: v.cy - vh / 2, w: vw, h: vh };
      return true;
    } catch {
      return false;
    }
  }
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const v = { cx: vb.x + vb.w / 2, cy: vb.y + vb.h / 2, s: cw / vb.w };
    const key = viewKey;
    if (!fitted || !key) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {
        /* private mode or similar */
      }
    }, 400);
  });

  function fit() {
    stopSlide();
    const w0 = totalW + 2 * MARGIN;
    const h0 = totalH + 2 * MARGIN;
    const aspect = cw / Math.max(1, ch);
    let vw = w0;
    let vh = w0 / aspect;
    if (vh < h0) {
      vh = h0;
      vw = h0 * aspect;
    }
    vb = { x: -MARGIN - (vw - w0) / 2, y: -MARGIN - (vh - h0) / 2, w: vw, h: vh };
  }

  /** On narrow screens the whole cabinet is rarely readable: start top left at a readable size. */
  function initialFit() {
    fit();
    const minScale = 1.6;
    if (cw < 700 && cw / vb.w < minScale && plan.board.fields > 0) {
      const vw = Math.min(totalW + 2 * MARGIN, Math.max(fieldW + 2 * MARGIN, cw / minScale));
      vb = { x: -MARGIN, y: -MARGIN, w: vw, h: vw / (cw / Math.max(1, ch)) };
    }
  }

  // ---------- Field by field (phones) ----------
  /** Visible width that shows one field, in mm. */
  const pageW = $derived(Math.max(fieldW + 2 * MARGIN, cw / 1.6));
  /** Phones with a cabinet wider than one page: fields are paged instead of scrolled freely. */
  const paging = $derived(cw < 700 && plan.board.fields > 1 && totalW + 2 * MARGIN > pageW + 1);
  /** Zoomed to about one field; closer or wider views scroll freely. */
  const paged = $derived(paging && vb.w > pageW * 0.9 && vb.w < pageW * 1.25);
  const pageX = (f: number, width = pageW) => Math.min(Math.max(-MARGIN, totalW + MARGIN - width), Math.max(-MARGIN, fieldX(f) + (fieldW - width) / 2));
  function nearestField(x: number) {
    let best = 0;
    for (let f = 1; f < plan.board.fields; f++) if (Math.abs(pageX(f) - x) < Math.abs(pageX(best) - x)) best = f;
    return best;
  }
  /** Field shown at the moment; while sliding already the destination. */
  let slideTo = $state<number | null>(null);
  const currentField = $derived(paged ? (slideTo ?? nearestField(vb.x)) : -1);

  /** Room below the last row, so that it can be scrolled clear of the buttons and the device bar. */
  const bottomRoom = () => (cw < 700 ? BAR_PX / scale : 0);
  /** Keeps the cabinet in view; from extends the range so that a view already outside does not jump. */
  function bounded(v: typeof vb, from?: typeof vb): typeof vb {
    const limit = (pos: number, start: number | undefined, end: number, room: number) =>
      Math.min(Math.max(-MARGIN, end + room, start ?? -MARGIN), Math.max(Math.min(-MARGIN, end, start ?? -MARGIN), pos));
    return { ...v, x: limit(v.x, from?.x, totalW + MARGIN - v.w, 0), y: limit(v.y, from?.y, totalH + MARGIN - v.h, bottomRoom()) };
  }

  let slideFrame = 0;
  let slideEnd: typeof vb | null = null;
  function stopSlide() {
    cancelAnimationFrame(slideFrame);
    slideFrame = 0;
    slideTo = null;
    slideEnd = null;
  }
  function slide(target: typeof vb, field: number | null = null) {
    stopSlide();
    const from = { ...vb };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      vb = target;
      return;
    }
    slideTo = field;
    slideEnd = target;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, now - t0) / 200);
      const k = 1 - (1 - t) ** 3;
      const mix = (a: number, b: number) => a + (b - a) * k;
      vb = { x: mix(from.x, target.x), y: mix(from.y, target.y), w: mix(from.w, target.w), h: mix(from.h, target.h) };
      if (gesture?.kind === "drag") dragTo(dragPoint);
      if (t < 1) slideFrame = requestAnimationFrame(step);
      else stopSlide();
    };
    slideFrame = requestAnimationFrame(step);
  }

  /** Shows a field over the full width; the rows stay at the same height. */
  function showField(field: number, y = vb.y) {
    const f = Math.min(plan.board.fields - 1, Math.max(0, field));
    const target = { x: pageX(f), y, w: pageW, h: (pageW * ch) / cw };
    slide({ ...target, y: bounded(target).y }, f);
  }

  function zoomAt(factor: number, cx = cw / 2, cy = ch / 2) {
    stopSlide();
    const minW = 60;
    const maxW = Math.max(totalW, totalH * (cw / ch)) * 2.5;
    const nw = Math.min(maxW, Math.max(minW, vb.w / factor));
    const k = nw / vb.w;
    const wx = vb.x + (cx / cw) * vb.w;
    const wy = vb.y + (cy / ch) * vb.h;
    vb = { x: wx - (cx / cw) * nw, y: wy - (cy / ch) * vb.h * k, w: nw, h: vb.h * k };
  }

  $effect(() => {
    if (!host) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      if (width < 10 || height < 10) return;
      const first = !fitted;
      // Keep the top-left corner and the scale; only the visible area grows or shrinks
      // (e.g. when the rail detail panel opens below the board).
      const keepScale = cw / vb.w;
      const ch0 = ch;
      cw = width;
      ch = height;
      if (first) {
        fitted = true;
        if (!restoreView()) initialFit();
        else if (paged) vb = { ...vb, x: pageX(nearestField(vb.x), vb.w) };
      } else {
        const shrunk = height < ch0;
        const pending = slideEnd;
        const field = slideTo;
        stopSlide();
        vb = { x: vb.x, y: vb.y, w: width / keepScale, h: height / keepScale };
        if (pending) slide({ ...pending, h: (pending.w * height) / width }, field);
        // The detail view opened below and took room: do not let it push the device under the bar.
        if (shrunk && sheetCovers() && editor.selectedDevice) reveal();
      }
    });
    ro.observe(host);
    return () => ro.disconnect();
  });

  // Bring the selected device into view when it was selected from outside (list, search).
  $effect(() => {
    if (!editor.focusTick) return;
    // Only react to an explicit request, not to every plan change or move.
    untrack(reveal);
  });

  function reveal() {
    const d = editor.selectedDevice;
    if (!d) return;
    const x = railX(d.field) + d.x + d.width / 2;
    const y = railY(d.row) + DEV_H / 2;
    const { w: fw, h: fh } = uncovered();
    if (paged) {
      const seen = y > vb.y + 10 && y < vb.y + vb.h * fh - 10;
      if (!seen || currentField !== d.field) showField(d.field, seen ? vb.y : y - (vb.h * fh) / 2);
      return;
    }
    const inside = x > vb.x + 10 && x < vb.x + vb.w * fw - 10 && y > vb.y + 10 && y < vb.y + vb.h * fh - 10;
    if (inside) return;
    if (editor.sheet && besideSheet()) {
      // Only as far sideways as needed, and back again when the properties close.
      const right = railX(d.field) + d.x + d.width + 6;
      const nx = Math.max(vb.x, right - vb.w * fw);
      const cy = y > vb.y + 10 && y < vb.y + vb.h - 10 ? vb.y : y - vb.h / 2;
      beforeSheet ??= { x: vb.x, y: vb.y };
      vb = { ...vb, x: Math.min(nx, railX(d.field) + d.x - 6), y: cy };
      return;
    }
    vb = { ...vb, x: x - (vb.w * fw) / 2, y: y - (vb.h * fh) / 2 };
  }

  /** Approximate height of the compact device bar in pixels. */
  const BAR_PX = 120;
  /** Position before the cabinet made way for the properties. */
  let beforeSheet: { x: number; y: number } | null = null;
  $effect(() => {
    if (editor.sheet) return;
    untrack(() => {
      if (beforeSheet) vb = { ...vb, ...beforeSheet };
      beforeSheet = null;
    });
  });

  /** Width of the properties column on tablets. */
  const PANEL_PX = 360;
  const besideSheet = () => innerWidth >= 700 && innerWidth < 1100;
  /** Below the three-column layout the properties or the device bar lie on top of the cabinet. */
  const sheetCovers = () => innerWidth < 1100;
  /** Share of the cabinet view, from the top left, that properties and device bar leave free. */
  function uncovered(): { w: number; h: number } {
    if (!sheetCovers()) return { w: 1, h: 1 };
    if (editor.editing && !editor.sheet) return { w: 1, h: Math.max(0.36, 1 - BAR_PX / ch) };
    // Phones: the sheet takes the lower 62 % of the screen.
    const free = innerHeight * 0.38 - (host?.getBoundingClientRect().top ?? 0);
    return innerWidth < 700 ? { w: 1, h: Math.min(1, Math.max(0.12, free / ch)) } : { w: Math.max(0.36, 1 - PANEL_PX / cw), h: 1 };
  }
  /** Phones and tablets: the device bar returns after a move and must not cover the device. */
  const keepVisible = () => {
    if (sheetCovers()) editor.focusTick++;
  };

  // Detail view: show one row filling the screen
  $effect(() => {
    const z = editor.railZoom;
    if (!z) return;
    untrack(() => {
      const vw = railW + LABEL_W + 2 * PAD;
      const vh = vw / (cw / Math.max(1, ch));
      stopSlide();
      vb = { x: fieldX(z.field), y: railY(z.row) + (DEV_H + BAR_H) / 2 - vh / 2, w: vw, h: vh };
      editor.railZoom = null;
    });
  });

  $effect(() => {
    const before = () => (printing = true);
    const after = () => (printing = false);
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => {
      removeEventListener("beforeprint", before);
      removeEventListener("afterprint", after);
    };
  });

  const viewBox = $derived(printing ? `${-MARGIN} ${-MARGIN} ${totalW + 2 * MARGIN} ${totalH + 2 * MARGIN}` : `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);

  // ---------- Pointer ----------
  interface Hit {
    field: number;
    row: number;
    /** Position on the DIN rail in mm. */
    x: number;
    onRail: boolean;
  }

  /** Control in the header of a row. */
  interface RowAction {
    name: "busbar" | "start" | "up" | "down";
    field: number;
    row: number;
  }

  function runAction(a: RowAction) {
    const cfg = railConfig(plan, a.field, a.row);
    if (a.name === "busbar") {
      const order: RailConfig["busbar"][] = ["none", "1P", "3P"];
      editor.setRail(a.field, a.row, { busbar: order[(order.indexOf(cfg.busbar) + 1) % order.length] });
    } else if (a.name === "start") {
      editor.setRail(a.field, a.row, { start: PHASES[(PHASES.indexOf(cfg.start) + 1) % PHASES.length] });
    } else {
      editor.swapRows(a.field, a.row, a.row + (a.name === "up" ? -1 : 1));
    }
  }

  function toWorld(e: { clientX: number; clientY: number }) {
    const r = svg!.getBoundingClientRect();
    return { x: vb.x + ((e.clientX - r.left) / r.width) * vb.w, y: vb.y + ((e.clientY - r.top) / r.height) * vb.h };
  }

  function hitRail(p: { x: number; y: number }): Hit | null {
    const field = Math.floor((p.x + GAP / 2) / (fieldW + GAP));
    const row = Math.floor((p.y - HEAD) / ROW_H);
    if (field < 0 || field >= plan.board.fields || row < 0 || row >= plan.board.rows) return null;
    const x = p.x - railX(field);
    return { field, row, x, onRail: x >= -PAD && x <= railW + PAD && p.y >= railY(row) - 3 };
  }

  type Ghost = { field: number; row: number; x: number; width: number; ok: boolean };
  let ghost = $state<Ghost | null>(null);
  /** Device currently being dragged. */
  let draggingId = $state<string | null>(null);

  function ghostFor(def: DeviceDef, width: number, hit: Hit, grabOffset: number, ignoreId?: string): Ghost {
    const wanted = hit.x - grabOffset;
    const fit = fitAt(plan, def, width, hit.field, hit.row, wanted, ignoreId);
    return { field: hit.field, row: hit.row, x: fit?.x ?? Math.max(0, Math.min(railW - width, wanted)), width, ok: fit != null };
  }

  const pointers = new Map<number, { x: number; y: number }>();
  let gesture: null | {
    kind: "pending" | "pan" | "drag" | "pinch";
    startX: number;
    startY: number;
    vb0: typeof vb;
    deviceId: string | null;
    action: RowAction | null;
    railRow: { field: number; row: number } | null;
    grab: number;
    pinch0: number;
    /** Paged fields scroll in one direction at a time. */
    axis?: "x" | "y";
    timer: ReturnType<typeof setTimeout> | null;
  } = null;

  const MOVE_TOLERANCE = 6;

  function endDrag() {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    draggingId = null;
    editor.dragging = false;
  }

  function dragTo(p: { clientX: number; clientY: number }) {
    const d = gesture?.deviceId ? w.devices.get(gesture.deviceId) : null;
    const hit = hitRail(toWorld(p));
    if (gesture && d && hit) ghost = ghostFor(w.def(d), d.width, hit, gesture.grab, d.id);
  }

  /** The cabinet scrolls along while a device is held near the edge. */
  const EDGE = 44;
  const MAX_SPEED = 480; // Bildschirmpixel je Sekunde
  let scrollFrame = 0;
  let dragPoint = { clientX: 0, clientY: 0 };

  function edgeSpeed(p: number, from: number, to: number) {
    const depth = p < from + EDGE ? p - from - EDGE : p > to - EDGE ? p - to + EDGE : 0;
    return Math.max(-1, Math.min(1, depth / EDGE)) * MAX_SPEED;
  }
  /** Moves towards the cabinet edge, but never beyond it (and never backwards). */
  function scrolled(pos: number, delta: number, size: number, total: number) {
    if (delta < 0) return Math.min(pos, Math.max(-MARGIN, pos + delta));
    return Math.max(pos, Math.min(total + MARGIN - size, pos + delta));
  }
  /** Paged fields: field to show next while a device is held at the side or over a field button. */
  const SIDE = 24;
  function dragField(): number | null {
    const tab = document.elementFromPoint(dragPoint.clientX, dragPoint.clientY)?.closest<HTMLElement>("[data-show-field]");
    if (tab) return Number(tab.dataset.showField);
    if (!paged) return null;
    const r = svg!.getBoundingClientRect();
    const f = currentField + (dragPoint.clientX < r.left + SIDE ? -1 : dragPoint.clientX > r.right - SIDE ? 1 : 0);
    return f < 0 || f >= plan.board.fields ? null : f;
  }
  function edgeScroll() {
    if (scrollFrame) return;
    let last = performance.now();
    let waiting: number | null = null;
    let since = 0;
    let turned = false;
    const step = (now: number) => {
      scrollFrame = 0;
      if (gesture?.kind !== "drag") return;
      const r = svg!.getBoundingClientRect();
      const field = paging ? dragField() : null;
      const turning = field != null && field !== currentField;
      if (!turning) {
        waiting = null;
        turned = false;
      } else if (slideTo != null) waiting = null;
      else if (waiting !== field) {
        waiting = field;
        since = now;
      } else if (now - since > (turned ? 800 : 400)) {
        // Hold on longer for every further field, so that there is time to let go of the edge.
        waiting = null;
        turned = true;
        showField(field);
      }
      const sx = paged ? 0 : edgeSpeed(dragPoint.clientX, r.left, r.right);
      // Above the cabinet are the field buttons: do not scroll while aiming at them.
      const sy = slideTo != null || (paging && dragPoint.clientY < r.top) ? 0 : edgeSpeed(dragPoint.clientY, r.top, r.bottom);
      if (!sx && !sy && !turning && slideTo == null) return;
      const mm = Math.min(50, Math.max(0, now - last)) / 1000 / scale;
      last = now;
      if (sx || sy) vb = { ...vb, x: scrolled(vb.x, sx * mm, vb.w, totalW), y: scrolled(vb.y, sy * mm, vb.h, totalH) };
      dragTo(dragPoint);
      scrollFrame = requestAnimationFrame(step);
    };
    scrollFrame = requestAnimationFrame(step);
  }

  function onpointerdown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    stopSlide();
    try {
      svg!.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone (e.g. very short tap) */
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      if (gesture?.timer) clearTimeout(gesture.timer);
      gesture = { kind: "pinch", startX: (a.x + b.x) / 2, startY: (a.y + b.y) / 2, vb0: { ...vb }, deviceId: null, action: null, railRow: null, grab: 0, pinch0: Math.hypot(a.x - b.x, a.y - b.y), timer: null };
      ghost = null;
      endDrag();
      return;
    }
    const target = e.target as Element;
    const deviceId = target.closest<SVGGElement>("[data-device]")?.dataset.device ?? null;
    const railEl = target.closest<SVGGElement>("[data-rail]");
    const railRow = railEl ? { field: Number(railEl.dataset.field), row: Number(railEl.dataset.row) } : null;
    const actionEl = target.closest<SVGGElement>("[data-action]");
    const action = actionEl && railRow ? ({ name: actionEl.dataset.action, ...railRow } as RowAction) : null;
    const d = deviceId ? w.devices.get(deviceId) : null;
    const p = toWorld(e);
    gesture = { kind: "pending", startX: e.clientX, startY: e.clientY, vb0: { ...vb }, deviceId, action, railRow, grab: d ? p.x - railX(d.field) - d.x : 0, pinch0: 0, timer: null };
    // Touch: drag a device only after a long press, otherwise the gesture pans the view.
    if (d && editor.editing && !editor.placing && !editor.moving && e.pointerType !== "mouse") {
      const g = gesture;
      g.timer = setTimeout(() => {
        if (gesture === g && g.kind === "pending") {
          g.kind = "drag";
          draggingId = d.id;
          editor.dragging = true;
          editor.sheet = false;
          editor.selectDevice(d.id, { focus: false });
          navigator.vibrate?.(10);
          ghost = { field: d.field, row: d.row, x: d.x, width: d.width, ok: true };
        }
      }, 380);
    }
  }

  function onpointermove(e: PointerEvent) {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture;

    if (!g) {
      // Mouse without a pressed button: preview while placing
      if (editor.placing && editor.editing && e.pointerType === "mouse") {
        const hit = hitRail(toWorld(e));
        const width = defWidthMM(editor.placing);
        ghost = hit?.onRail ? ghostFor(editor.placing, width, hit, width / 2) : null;
      }
      return;
    }

    if (g.kind === "pinch" && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const r = svg!.getBoundingClientRect();
      const k = Math.min(g.vb0.w / 60, Math.max(0.2, dist / Math.max(1, g.pinch0)));
      const nw = g.vb0.w / k;
      const nh = g.vb0.h / k;
      // The point under the start centre moves along with the current centre
      const wx = g.vb0.x + ((g.startX - r.left) / r.width) * g.vb0.w;
      const wy = g.vb0.y + ((g.startY - r.top) / r.height) * g.vb0.h;
      vb = { x: wx - ((cx - r.left) / r.width) * nw, y: wy - ((cy - r.top) / r.height) * nh, w: nw, h: nh };
      return;
    }

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (g.kind === "pending" && Math.hypot(dx, dy) > MOVE_TOLERANCE) {
      if (g.timer) clearTimeout(g.timer);
      const d = g.deviceId ? w.devices.get(g.deviceId) : null;
      if (d && editor.editing && !editor.placing && !editor.moving && e.pointerType === "mouse") {
        g.kind = "drag";
        draggingId = d.id;
        editor.selectDevice(d.id);
      } else {
        g.kind = "pan";
        if (paged && e.pointerType !== "mouse") g.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      }
    }
    if (g.kind === "pan") {
      const next = { ...vb, x: g.vb0.x - (g.axis === "y" ? 0 : dx / scale), y: g.vb0.y - (g.axis === "x" ? 0 : dy / scale) };
      vb = e.pointerType === "mouse" ? next : bounded(next, g.vb0);
    } else if (g.kind === "drag" && g.deviceId) {
      dragTo(e);
      dragPoint = { clientX: e.clientX, clientY: e.clientY };
      if (e.pointerType !== "mouse") edgeScroll();
    }
  }

  function onpointerup(e: PointerEvent) {
    pointers.delete(e.pointerId);
    const g = gesture;
    if (!g) return;
    if (g.timer) clearTimeout(g.timer);
    if (g.kind === "pinch") {
      if (pointers.size < 2) {
        gesture = null;
        if (paged) showField(nearestField(vb.x));
        else slide(bounded(vb));
      }
      return;
    }
    gesture = null;
    endDrag();

    if (g.kind === "pan" && paged && e.pointerType !== "mouse") {
      // A short swipe is enough for the next field.
      const dx = e.clientX - g.startX;
      const from = nearestField(g.vb0.x);
      showField(g.axis === "x" && Math.abs(dx) > 40 ? from - Math.sign(dx) : nearestField(vb.x));
      return;
    }

    if (g.kind === "drag" && g.deviceId) {
      const gh = ghost;
      ghost = null;
      if (gh?.ok && editor.move(g.deviceId, gh.field, gh.row, gh.x)) keepVisible();
      return;
    }
    if (g.kind !== "pending") return;

    // Tap or click
    if (g.action && editor.editing) return runAction(g.action);
    const hit = hitRail(toWorld(e));
    if (editor.placing && editor.editing) {
      if (hit?.onRail) {
        editor.place(hit.field, hit.row, hit.x - defWidthMM(editor.placing) / 2);
        if (e.pointerType !== "mouse") ghost = null;
      }
      return;
    }
    if (editor.moving && editor.editing) {
      if (hit?.onRail) {
        editor.moveSelectedTo(hit.field, hit.row, hit.x);
        keepVisible();
      }
      return;
    }
    if (g.deviceId) editor.selectDevice(g.deviceId, { focus: sheetCovers() });
    else if (g.railRow) editor.select({ kind: "rail", ...g.railRow });
    else editor.select(null);
  }

  function onpointercancel(e: PointerEvent) {
    pointers.delete(e.pointerId);
    if (gesture?.timer) clearTimeout(gesture.timer);
    gesture = null;
    endDrag();
    ghost = null;
  }

  function onwheel(e: WheelEvent) {
    e.preventDefault();
    stopSlide();
    const r = svg!.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) {
      zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
    } else {
      const unit = e.deltaMode === 1 ? 16 : 1;
      const dx = (e.shiftKey ? e.deltaY : e.deltaX) * unit;
      const dy = (e.shiftKey ? 0 : e.deltaY) * unit;
      vb = { ...vb, x: vb.x + dx / scale, y: vb.y + dy / scale };
    }
  }

  function activate(e: KeyboardEvent, action: () => void) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    action();
  }

  function onpointerleave() {
    if (!gesture) ghost = null;
  }

  /** The board handles all touches itself: without this the browser may swallow the first tap after a swipe. */
  function ontouchmove(e: TouchEvent) {
    if (e.cancelable) e.preventDefault();
  }

  function gestures(node: SVGSVGElement) {
    node.addEventListener("touchmove", ontouchmove, { passive: false });
    node.addEventListener("pointerdown", onpointerdown);
    node.addEventListener("pointermove", onpointermove);
    node.addEventListener("pointerup", onpointerup);
    node.addEventListener("pointercancel", onpointercancel);
    node.addEventListener("pointerleave", onpointerleave);
    node.addEventListener("wheel", onwheel, { passive: false });
    return {
      destroy() {
        endDrag();
        stopSlide();
        node.removeEventListener("touchmove", ontouchmove);
        node.removeEventListener("pointerdown", onpointerdown);
        node.removeEventListener("pointermove", onpointermove);
        node.removeEventListener("pointerup", onpointerup);
        node.removeEventListener("pointercancel", onpointercancel);
        node.removeEventListener("pointerleave", onpointerleave);
        node.removeEventListener("wheel", onwheel);
      },
    };
  }

  function railKey(e: KeyboardEvent, field: number, row: number) {
    activate(e, () => {
      if (editor.placing && editor.editing) editor.place(field, row, 0);
      else if (editor.moving && editor.editing) editor.moveSelectedTo(field, row, 0);
      else editor.select({ kind: "rail", field, row });
    });
  }

  function deviceKey(e: KeyboardEvent, id: string) {
    activate(e, () => editor.selectDevice(id, { focus: true }));
  }

  function actionKey(e: KeyboardEvent, action: RowAction) {
    activate(e, () => runAction(action));
  }

  // ---------- Rendering ----------
  const COLOR: Record<Conductor, string> = { L1: "var(--l1)", L2: "var(--l2)", L3: "var(--l3)", N: "var(--n)", PE: "var(--pe)" };

  /** Colour strip at the bottom of a device: one segment per pole. */
  function poles(d: Device): (Conductor | null)[] {
    const def = w.def(d);
    const ins = def.inputs.filter((p) => p.kind !== "ctrl");
    if (ins.length) return ins.map((p) => w.inputPotential(d, p.id));
    return def.outputs.map((p) => w.outputPotential(d.id, p.id));
  }

  /** Font size for narrow devices labelled vertically. */
  const narrowSize = (width: number) => Math.min(7, Math.max(2.8, width * 0.42));
  /** Mean glyph width of the bold names, in em. */
  const BOLD = 0.64;
  /** Size and top edge of the icon: above the name on narrow devices, in the middle of wide ones. */
  function iconBox(d: Device): { size: number; x: number; y: number } {
    if (d.width >= 30) return { size: 16, x: (d.width - 16) / 2, y: 30.5 };
    const size = Math.min(11, d.width * 0.8);
    // Next to the dot of new devices, or below it if there is no room beside it.
    const isNew = d.status === "new";
    return { size, x: (d.width - size) / 2 - (isNew && d.width >= 16 ? 2 : 0), y: isNew && d.width < 16 ? 10 : 5.5 };
  }
  /** Name of a narrow device; below an icon it is set smaller before it is cut. */
  function narrowName(d: Device, s: string): { text: string; size: number } {
    const size = narrowSize(d.width);
    if (!d.icon) return { text: fit2(s, DEV_H - 16, size, BOLD), size };
    const box = iconBox(d);
    const room = DEV_H - 11 - box.y - box.size;
    const smaller = Math.min(size, Math.max(size * 0.62, room / ((s.length + 0.01) * BOLD)));
    return { text: fit2(s, room, smaller, BOLD), size: smaller };
  }
  const fit2 = (s: string, mm: number, size: number, em = 0.56) => {
    const max = Math.max(1, Math.floor(mm / (size * em)));
    return s.length > max ? s.slice(0, Math.max(1, max - 1)) + "…" : s;
  };

  interface Shape {
    d: Device;
    x: number;
    y: number;
    name: string;
    kind: string;
    tech: string;
    poles: (Conductor | null)[];
    narrow: boolean;
    role: string;
    /** Width and RCD group, e.g. "4 TE · RCD A". */
    meta: string;
    tip: string;
  }

  const shapes = $derived<Shape[]>(
    plan.devices
      .filter((d) => d.field < plan.board.fields && d.row < plan.board.rows)
      .map((d) => {
        const def = w.def(d);
        const group = w.group(d);
        const meta = widthText(d.width, def) + (group ? ` · RCD ${group}` : "");
        const tip = [d.label || def.label, d.label ? def.label : "", d.tech, d.icon ? iconLabel(d.icon.name) : "", meta, `Phase: ${w.phaseText(d)}`].filter(Boolean).join("\n");
        return { d, x: railX(d.field) + d.x, y: railY(d.row), name: d.label, kind: def.label, tech: d.tech, poles: poles(d), narrow: d.width < 30, role: def.role, meta, tip };
      }),
  );

  /** Devices connected to the selection (feeding it or hanging on it). */
  const related = $derived.by(() => {
    const d = editor.selectedDevice;
    const ids = new Set<string>();
    if (!d) return ids;
    for (const p of w.def(d).inputs) {
      const l = w.link(d, p.id);
      if (l) ids.add(l.from);
    }
    for (const c of w.children(d.id)) ids.add(c.id);
    return ids;
  });

  const rails = $derived.by(() => {
    const out: { f: number; r: number; x: number; y: number; bar: (Conductor | null | undefined)[]; selected: boolean; cfg: RailConfig; usage: string }[] = [];
    const sel = editor.selection;
    for (let f = 0; f < plan.board.fields; f++) {
      for (let r = 0; r < plan.board.rows; r++) {
        const cfg = railConfig(plan, f, r);
        // No busbar underneath a feeding device (RCD, main switch): it starts at its outgoing side.
        const feeders = w.onRail(f, r).filter((d) => w.def(d).busbarFeed);
        const covered = (x: number) => feeders.some((d) => x > d.x && x < d.x + d.width);
        const bar =
          cfg.busbar === "none" ? [] : Array.from({ length: plan.board.te }, (_, i) => (covered(i * TE + TE / 2) ? undefined : w.busbarPhaseAt(f, r, i * TE + 1)));
        out.push({ f, r, x: railX(f), y: railY(r), bar, selected: sel?.kind === "rail" && sel.field === f && sel.row === r, cfg, usage: railUsage(plan, f, r) });
      }
    }
    return out;
  });

  const cursor = $derived(editor.placing && editor.editing ? "copy" : editor.moving && editor.editing ? "move" : "grab");
  const edit = $derived(editor.editing && editor.canEdit);
  /** The row arrows sit flush with the right end of the rail. */
  const moveX = $derived(railW - 26);
  /** Very narrow boards: shorter busbar button so that the arrows still fit beside it. */
  const compact = $derived(railW < 136);
  const busbarW = $derived(compact ? 30 : 56);
  const BUSBAR_TEXT = { none: "keine", "1P": "1-phasig", "3P": "3-phasig" } as const;
</script>

{#snippet moveChip(rail: { f: number; r: number; x: number; y: number }, name: "up" | "down", enabled: boolean)}
  {@const label = name === "up" ? "Reihe nach oben" : "Reihe nach unten"}
  <!-- At the first and last row the unusable arrow stays visible but dimmed, so the pair lines up in every row. -->
  <g
    class="chip no-print"
    class:disabled={!enabled}
    data-action={enabled ? name : undefined}
    transform="translate({rail.x + moveX + (name === "up" ? 0 : 14)} {rail.y - 16})"
    role="button"
    tabindex={enabled ? 0 : -1}
    aria-label={label}
    aria-disabled={!enabled}
    onkeydown={(e) => enabled && actionKey(e, { name, field: rail.f, row: rail.r })}
  >
    <title>{label}</title>
    <rect width="12" height="12" rx="2" />
    <path d={name === "up" ? "M3.5 7.3 6 4.8 8.5 7.3" : "M3.5 4.8 6 7.3 8.5 4.8"} />
  </g>
{/snippet}

<div class="layout">
{#if paging}
  <nav class="fields no-print" aria-label="Felder">
    {#each { length: plan.board.fields } as _, f}
      <button class:on={currentField === f} data-show-field={f} aria-current={currentField === f ? "true" : undefined} aria-label={`Feld ${f + 1} zeigen`} onclick={() => showField(f)}>{plan.board.fields > 4 ? "" : "Feld "}{f + 1}</button>
    {/each}
  </nav>
{/if}
<div class="board" bind:this={host}>
  <svg bind:this={svg} {viewBox} role="group" aria-label="Schrankansicht" style:cursor use:gestures>
    {#each { length: plan.board.fields } as _, f}
      <rect class="field" x={fieldX(f)} y="0" width={fieldW} height={totalH} rx="3" />
      <text class="field-title" x={fieldX(f) + PAD} y="9.5">Feld {f + 1}</text>
      <text class="field-meta" x={fieldX(f) + fieldW - PAD} y="9.5">{count(plan.board.rows, "Reihe", "Reihen")} · {plan.board.te} TE</text>
    {/each}

    {#each rails as rail (`${rail.f}:${rail.r}`)}
      <g data-rail data-field={rail.f} data-row={rail.r} class="rail" class:selected={rail.selected}>
        <rect
          class="rail-hit"
          x={fieldX(rail.f) + 1}
          y={rail.y - ROW_TOP + 1}
          width={fieldW - 2}
          height={ROW_H - 2}
          rx="2"
          role="button"
          tabindex="0"
          aria-label={`Feld ${rail.f + 1}, Reihe ${rail.r + 1} ${(editor.placing || editor.moving) && edit ? "belegen" : "auswählen"}`}
          onkeydown={(e) => railKey(e, rail.f, rail.r)}
        />
        <text class="row-title" x={rail.x} y={rail.y - 8}>Reihe {rail.r + 1}</text>
        {#if !edit || railW >= 190}<text class="row-usage" x={rail.x + (edit ? moveX - 5 : railW)} y={rail.y - 8}>{rail.usage}</text>{/if}
        {#if edit}
          <g class="chip no-print" data-action="busbar" transform="translate({rail.x + 32} {rail.y - 16})" role="button" tabindex="0" aria-label="Stromschiene umschalten" onkeydown={(e) => actionKey(e, { name: "busbar", field: rail.f, row: rail.r })}>
            <title>Stromschiene umschalten: keine → 1-phasig → 3-phasig</title>
            <rect width={busbarW} height="12" rx="2" />
            <text x={busbarW / 2} y="8.3">{compact ? "" : "Schiene: "}{BUSBAR_TEXT[rail.cfg.busbar]}</text>
          </g>
          {#if rail.cfg.busbar !== "none"}
            <g class="chip no-print" data-action="start" transform="translate({rail.x + 35 + busbarW} {rail.y - 16})" role="button" tabindex="0" aria-label={(rail.cfg.busbar === "1P" ? "Phase" : "Startphase") + " der Schiene wechseln"} onkeydown={(e) => actionKey(e, { name: "start", field: rail.f, row: rail.r })}>
              <title>{rail.cfg.busbar === "1P" ? "Phase" : "Startphase"} der Schiene wechseln</title>
              <rect width="16" height="12" rx="2" />
              <text x="8" y="8.3">{rail.cfg.start}</text>
            </g>
          {/if}
          {@render moveChip(rail, "up", rail.r > 0)}
          {@render moveChip(rail, "down", rail.r < plan.board.rows - 1)}
        {:else if rail.cfg.busbar !== "none"}
          <text class="row-info" x={rail.x + 32} y={rail.y - 8}>Schiene {BUSBAR_TEXT[rail.cfg.busbar]} ab {rail.cfg.start}</text>
        {/if}
        <rect class="din" x={rail.x - 3} y={rail.y + DEV_H / 2 - 8} width={railW + 6} height="16" rx="1" />
        {#each { length: plan.board.te + 1 } as _, i}
          <line class="tick" x1={rail.x + i * TE} x2={rail.x + i * TE} y1={rail.y + DEV_H / 2 - 8} y2={rail.y + DEV_H / 2 + 8} />
        {/each}
        {#each rail.bar as c, i}
          {#if c !== undefined}
            <rect class="bar" x={rail.x + i * TE + 0.4} y={rail.y + BAR_Y} width={TE - 0.8} height={BAR_H} fill={c ? COLOR[c] : "var(--unknown)"} />
          {/if}
        {/each}
      </g>
    {/each}

    {#each shapes as s (s.d.id)}
      {@const sel = editor.selectedDevice?.id === s.d.id}
      <g
        data-device={s.d.id}
        class="device role-{s.role}"
        class:selected={sel}
        class:related={related.has(s.d.id)}
        class:new={s.d.status === "new"}
        class:dim={(editor.matches != null && !editor.matches.has(s.d.id)) || draggingId === s.d.id}
        transform="translate({s.x} {s.y})"
        role="button"
        tabindex="0"
        aria-label={`${s.name || s.kind} öffnen`}
        onkeydown={(e) => deviceKey(e, s.d.id)}
      >
        <title>{s.tip}</title>
        <rect class="body" width={s.d.width} height={DEV_H} rx="1.2" />
        <rect class="role" x="0.6" y="0.6" width={Math.max(0, s.d.width - 1.2)} height="3.4" rx="0.8" />
        {#if s.poles.length}
          {@const pw = (s.d.width - 1.2) / s.poles.length}
          {#each s.poles as c, i}
            <rect class="pole" x={0.6 + i * pw} y={DEV_H - 6.6} width={pw} height="6" fill={c ? COLOR[c] : "var(--unknown)"} />
          {/each}
        {/if}
        {#if s.narrow}
          {@const label = narrowName(s.d, s.name || s.kind)}
          <text class="t-name" font-size={label.size} transform="translate({s.d.width / 2} {DEV_H - 9}) rotate(-90)" dominant-baseline="central">
            {label.text}
          </text>
        {:else}
          <text class="t-name" x={s.d.width / 2} y="18" text-anchor="middle" font-size="6.4">{fit2(s.name || s.kind, s.d.width - 3, 6.4, BOLD)}</text>
          {#if s.name}<text class="t-sub" x={s.d.width / 2} y="27" text-anchor="middle" font-size="4.8">{fit2(s.kind, s.d.width - 3, 4.8)}</text>{/if}
          <text class="t-tech" x={s.d.width / 2} y={DEV_H - 18} text-anchor="middle" font-size="5">{fit2(s.tech, s.d.width - 3, 5)}</text>
          <text class="t-sub" x={s.d.width / 2} y={DEV_H - 10.5} text-anchor="middle" font-size="4.2">{fit2(s.meta, s.d.width - 3, 4.2)}</text>
        {/if}
        {#if s.d.icon}
          {@const box = iconBox(s.d)}
          <path class="icon" d={s.d.icon.path} transform="translate({box.x} {box.y}) scale({box.size / 24})" />
        {/if}
        {#if s.d.status === "new"}<circle class="new-dot" cx={s.d.width - 3} cy="7.5" r="1.6" />{/if}
      </g>
    {/each}

    {#if ghost}
      <rect class="ghost" class:bad={!ghost.ok} x={railX(ghost.field) + ghost.x} y={railY(ghost.row)} width={ghost.width} height={DEV_H} rx="1.2" />
    {/if}
  </svg>

  <div class="zoom no-print">
    <Button icon="plus" iconOnly label="Vergrößern" onclick={() => zoomAt(1.3)} />
    <Button icon="minus" iconOnly label="Verkleinern" onclick={() => zoomAt(1 / 1.3)} />
    <Button icon="fit" iconOnly label="Ganzen Schrank zeigen" onclick={fit} />
  </div>
</div>
</div>

<style>
  .layout {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .fields {
    display: flex;
    flex: none;
    gap: var(--s1);
    padding: var(--s1) var(--s2);
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }
  .fields button {
    flex: 1;
    min-width: 0;
    min-height: 36px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--text-2);
    font-size: var(--fs-sm);
    font-weight: 600;
    cursor: pointer;
  }
  .fields button.on {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .board {
    position: relative;
    flex: 1;
    width: 100%;
    min-height: 0;
    background: var(--board-bg);
    overflow: hidden;
  }
  svg {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  svg:active {
    cursor: grabbing;
  }
  text {
    font-family: var(--font);
    pointer-events: none;
  }
  .field {
    fill: var(--field-bg);
    stroke: var(--border-strong);
    stroke-width: 0.4;
  }
  .field-title {
    font-size: 6px;
    font-weight: 650;
    fill: var(--text-2);
  }
  .rail-hit {
    fill: transparent;
  }
  .rail.selected .rail-hit,
  .rail-hit:focus-visible {
    fill: var(--accent-soft);
    stroke: var(--accent);
    stroke-width: 0.5;
  }
  .rail-hit:focus-visible {
    outline: none;
  }
  .field-meta {
    font-size: 4.6px;
    fill: var(--text-3);
    text-anchor: end;
  }
  .row-title {
    font-size: 6.2px;
    font-weight: 650;
    fill: var(--text-2);
  }
  .rail.selected .row-title {
    fill: var(--accent);
  }
  .row-usage,
  .row-info {
    font-size: 5.4px;
    fill: var(--text-3);
  }
  .row-usage {
    text-anchor: end;
  }
  .chip {
    cursor: pointer;
  }
  .chip rect {
    fill: var(--surface);
    stroke: var(--border-strong);
    stroke-width: 0.35;
  }
  .chip:hover rect,
  .chip:focus-visible rect {
    fill: var(--accent-soft);
    stroke: var(--accent);
  }
  .chip:focus-visible {
    outline: none;
  }
  .chip path {
    fill: none;
    stroke: var(--text);
    stroke-width: 1;
    stroke-linecap: round;
    stroke-linejoin: round;
    pointer-events: none;
  }
  .chip.disabled {
    opacity: 0.35;
    pointer-events: none;
  }
  .chip text {
    font-size: 5.6px;
    font-weight: 600;
    fill: var(--text);
    text-anchor: middle;
  }
  .din {
    fill: var(--rail);
    opacity: 0.55;
  }
  .tick {
    stroke: var(--field-bg);
    stroke-width: 0.3;
  }
  .bar {
    stroke: var(--border-strong);
    stroke-width: 0.15;
  }

  .device {
    cursor: pointer;
  }
  .body {
    fill: var(--device);
    stroke: var(--device-stroke);
    stroke-width: 0.45;
  }
  .role {
    fill: var(--text-3);
  }
  .role-rcd .role {
    fill: var(--role-rcd);
  }
  .role-protection .role {
    fill: var(--role-protection);
  }
  .role-switch .role {
    fill: var(--role-switch);
  }
  .role-distribution .role {
    fill: var(--role-distribution);
  }
  .role-terminal .role {
    fill: var(--role-terminal);
  }
  .role-meter .role {
    fill: var(--role-meter);
  }
  .role-control .role {
    fill: var(--role-control);
  }
  .role-spd .role {
    fill: var(--role-spd);
  }
  .pole {
    stroke: var(--device);
    stroke-width: 0.25;
  }
  .icon {
    fill: var(--device-text);
  }
  .t-name {
    font-weight: 650;
    fill: var(--device-text);
  }
  .t-sub,
  .t-tech {
    fill: var(--text-2);
  }
  .new .body {
    stroke: var(--ok);
    stroke-width: 0.8;
    stroke-dasharray: 2.4 1.2;
  }
  .new-dot {
    fill: var(--ok);
  }
  .related .body {
    stroke: var(--accent);
    stroke-width: 0.9;
    stroke-dasharray: 1.5 1;
  }
  .selected .body,
  .device:focus-visible .body {
    stroke: var(--accent);
    stroke-width: 1.3;
    stroke-dasharray: none;
  }
  .device:focus-visible {
    outline: none;
  }
  .dim {
    opacity: 0.22;
  }
  .ghost {
    fill: var(--accent);
    fill-opacity: 0.18;
    stroke: var(--accent);
    stroke-width: 0.8;
    stroke-dasharray: 2 1.2;
    pointer-events: none;
  }
  .ghost.bad {
    fill: var(--danger);
    stroke: var(--danger);
  }

  .zoom {
    position: absolute;
    right: var(--s3);
    bottom: calc(var(--s3) + env(safe-area-inset-bottom));
    display: grid;
    gap: var(--s1);
    padding: var(--s1);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow);
  }

  @media print {
    .layout {
      display: block;
      height: auto;
    }
    .board {
      height: auto;
      overflow: visible;
    }
    svg {
      height: auto;
      max-height: 170mm;
    }
  }
</style>
