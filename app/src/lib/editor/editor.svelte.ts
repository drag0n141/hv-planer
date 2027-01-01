/** State of the open plan: data, selection, undo/redo, saving. */
import { ApiError, api, type Permission } from "../api";
import { app } from "../app.svelte";
import { iconLabel } from "../domain/icons";
import { loadPlanData } from "../domain/legacy";
import * as ops from "../domain/plan";
import { emptyPlan, type Device, type DeviceDef, type Link, type Plan, type RailConfig } from "../domain/types";
import { Wiring } from "../domain/wiring";
import { feedback } from "../ui/feedback.svelte";

export type Selection = { kind: "device"; id: string } | { kind: "rail"; field: number; row: number } | null;
export type View = "board" | "list" | "logic" | "circuits" | "bom" | "check";
export type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

interface Meta {
  id: number;
  version: number;
  permission: Permission;
  ownerName: string | null;
  mine: boolean;
}

/** Settings that apply per browser and are not part of the plan. */
function stored(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}
function store(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* private mode or similar */
  }
}

const UNDO_LIMIT = 100;
const AUTOSAVE_MS = 2500;
const COALESCE_MS = 1200;

export class Editor {
  plan = $state.raw<Plan>(emptyPlan());
  meta = $state<Meta | null>(null);
  /** Plan comes from the old format and is shown as a preview only. */
  legacy = $state(false);
  selection = $state<Selection>(null);
  /** Device from the palette that is placed next. */
  placing = $state.raw<DeviceDef | null>(null);
  /** The selected device moves to the position tapped next. */
  moving = $state(false);
  /** A device is being dragged by touch: overlays make way for the cabinet. */
  dragging = $state(false);
  /** Phones and tablets: properties sheet opened from the compact device bar. */
  sheet = $state(false);
  editing = $state(false);
  view = $state<View>("board");
  query = $state("");
  saveState = $state<SaveState>("saved");
  /** Incremented when the cabinet view should bring a device into view. */
  focusTick = $state(0);
  /** "Jump to selection": the view follows every selection and placement. */
  autoJump = $state(stored("hv2:autoJump", false));
  /** Rail detail view below the cabinet. */
  showDetail = $state(stored("hv2:detail", true));
  /** Row the cabinet view should zoom to. */
  railZoom = $state.raw<{ field: number; row: number } | null>(null);

  private undoStack = $state.raw<Plan[]>([]);
  private redoStack = $state.raw<Plan[]>([]);
  private lastKey = "";
  private lastAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> | null = null;

  wiring = $derived(new Wiring(this.plan));
  canEdit = $derived(this.meta != null && this.meta.permission !== "viewer" && !this.legacy);
  canUndo = $derived(this.undoStack.length > 0);
  canRedo = $derived(this.redoStack.length > 0);
  selectedDevice = $derived.by<Device | null>(() => {
    const s = this.selection;
    return s?.kind === "device" ? (this.wiring.devices.get(s.id) ?? null) : null;
  });
  /** IDs of the devices matching the search; null without a search term. */
  matches = $derived.by<Set<string> | null>(() => {
    const q = this.query.trim().toLocaleLowerCase("de");
    if (!q) return null;
    const hit = new Set<string>();
    for (const d of this.plan.devices) {
      const def = this.wiring.def(d);
      if ([d.label, d.tech, def.label, d.group, d.note ?? "", d.icon ? iconLabel(d.icon.name) : ""].some((t) => t.toLocaleLowerCase("de").includes(q))) hit.add(d.id);
    }
    return hit;
  });

  // ---------- Loading and saving ----------

  async open(id: number) {
    this.reset();
    const p = await api.plan(id);
    const { plan, legacy } = loadPlanData(p.data, app.catalog);
    if (!plan.name) plan.name = p.name;
    this.plan = plan;
    this.legacy = legacy;
    this.meta = { id: p.id, version: p.version, permission: p.permission, ownerName: p.owner_name, mine: p.mine };
    const roomy = matchMedia("(pointer: fine)").matches && innerWidth >= 900;
    this.editing = this.canEdit && roomy;
  }

  private reset() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.plan = emptyPlan();
    this.meta = null;
    this.legacy = false;
    this.select(null);
    this.placing = null;
    this.dragging = false;
    this.view = "board";
    this.query = "";
    this.saveState = "saved";
    this.undoStack = [];
    this.redoStack = [];
  }

  close() {
    this.reset();
  }

  get dirty() {
    return this.saveState !== "saved";
  }

  private schedule() {
    this.saveState = "dirty";
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), AUTOSAVE_MS);
  }

  /** Saves immediately. On a conflict the state stays "conflict" until the user decides. */
  async save({ overwrite = false } = {}): Promise<void> {
    if (!this.meta || !this.canEdit) return;
    if (this.saving) await this.saving;
    if (this.saveState === "saved" && !overwrite) return;
    if (this.saveState === "conflict" && !overwrite) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const meta = this.meta;
    const sent = this.plan;
    this.saveState = "saving";
    this.saving = (async () => {
      try {
        if (overwrite) meta.version = (await api.plan(meta.id)).version;
        const r = await api.savePlan(meta.id, sent.name.trim() || "Unbenannter Plan", sent, meta.version);
        meta.version = r.version;
        // Changes made in the meantime stay "dirty" and are saved by the timer.
        if (this.plan === sent) this.saveState = "saved";
        else this.schedule();
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) this.saveState = "conflict";
        else if (e instanceof ApiError && e.status === 401) this.saveState = "error"; // the app shows a notice; saving continues after signing in
        else {
          this.saveState = "error";
          feedback.error(e);
        }
      }
    })();
    await this.saving;
    this.saving = null;
  }

  /** Discards local changes and loads the server state. */
  async reload() {
    if (this.meta) await this.open(this.meta.id);
  }

  // ---------- Changes ----------

  /**
   * Applies a new plan state. Consecutive changes with the same key
   * (e.g. typing in a text field) form a single undo step.
   */
  commit(next: Plan | null | undefined, key = ""): boolean {
    if (!next || next === this.plan || !this.canEdit) return false;
    const now = Date.now();
    const coalesce = key !== "" && key === this.lastKey && now - this.lastAt < COALESCE_MS;
    if (!coalesce) this.undoStack = [...this.undoStack.slice(-(UNDO_LIMIT - 1)), this.plan];
    this.redoStack = [];
    this.lastKey = key;
    this.lastAt = now;
    this.plan = next;
    this.schedule();
    return true;
  }

  undo() {
    const prev = this.undoStack.at(-1);
    if (!prev || !this.canEdit) return;
    this.undoStack = this.undoStack.slice(0, -1);
    this.redoStack = [...this.redoStack, this.plan];
    this.apply(prev);
  }

  redo() {
    const next = this.redoStack.at(-1);
    if (!next || !this.canEdit) return;
    this.redoStack = this.redoStack.slice(0, -1);
    this.undoStack = [...this.undoStack, this.plan];
    this.apply(next);
  }

  private apply(plan: Plan) {
    // The palette switch is a tool setting, not a change to the plan content.
    this.plan = { ...plan, insertStatus: this.plan.insertStatus };
    this.lastKey = "";
    const s = this.selection;
    if (s?.kind === "device" && !plan.devices.some((d) => d.id === s.id)) this.select(null);
    this.schedule();
  }

  // ---------- Actions ----------

  select(sel: Selection, { focus = this.autoJump }: { focus?: boolean } = {}) {
    this.selection = sel;
    this.moving = false;
    if (sel?.kind !== "device") this.sheet = false;
    if (focus && sel?.kind === "device") this.focusTick++;
  }

  setAutoJump(on: boolean) {
    this.autoJump = on;
    store("hv2:autoJump", on);
  }

  setShowDetail(on: boolean) {
    this.showDetail = on;
    store("hv2:detail", on);
  }

  zoomToRail(field: number, row: number) {
    this.view = "board";
    this.railZoom = { field, row };
  }

  selectDevice(id: string, opts?: { focus?: boolean }) {
    this.select({ kind: "device", id }, opts);
  }

  /** Phones and tablets: show all properties of the selected device and keep it visible beside the sheet. */
  openSheet() {
    this.sheet = true;
    this.focusTick++;
  }

  startMoving() {
    this.placing = null;
    this.moving = this.selectedDevice != null;
  }

  /** Moves the selected device so that its centre is at x. Stays active if there is no room. */
  moveSelectedTo(field: number, row: number, x: number) {
    const d = this.selectedDevice;
    if (d && !this.move(d.id, field, row, x - d.width / 2)) return;
    this.moving = false;
  }

  place(field: number, row: number, x: number) {
    if (!this.placing) return;
    const r = ops.placeDevice(this.plan, this.placing, field, row, x);
    if (!r) return feedback.toast("Nicht genug Platz auf dieser Reihe.", "error");
    this.commit(r.plan);
    this.select({ kind: "device", id: r.id });
  }

  move(id: string, field: number, row: number, x: number): boolean {
    const next = ops.moveDevice(this.plan, id, field, row, x);
    if (!next) feedback.toast("Nicht genug Platz auf dieser Reihe.", "error");
    else this.commit(next);
    return next != null;
  }

  /** Position one grid step further; null if it is occupied or outside the row. */
  private nudged(dir: -1 | 1): number | null {
    const d = this.selectedDevice;
    if (!d) return null;
    const x = d.x + dir * (ops.usesTE(this.wiring.def(d)) ? 18 : 0.5);
    return ops.isFree(this.plan, d.field, d.row, x, d.width, d.id) ? x : null;
  }

  canNudge(dir: -1 | 1) {
    return this.nudged(dir) != null;
  }

  /** Moves the selected device by one grid step. */
  nudge(dir: -1 | 1) {
    const d = this.selectedDevice;
    const x = this.nudged(dir);
    if (d && x != null) this.commit(ops.updateDevice(this.plan, d.id, { x: Math.round(x * 10) / 10 }), `nudge:${d.id}`);
  }

  patch(id: string, patch: Parameters<typeof ops.updateDevice>[2], key = "") {
    this.commit(ops.updateDevice(this.plan, id, patch), key && `${key}:${id}`);
  }

  resize(id: string, width: number) {
    const next = ops.resizeDevice(this.plan, id, width);
    if (!next) feedback.toast("Diese Breite passt nicht bis zum Reihenende.", "error");
    else this.commit(next, `width:${id}`);
  }

  removeSelected() {
    const d = this.selectedDevice;
    if (!d) return;
    this.commit(ops.removeDevice(this.plan, d.id));
    this.select(null);
  }

  duplicateSelected() {
    const d = this.selectedDevice;
    if (!d) return;
    const r = ops.duplicateDevice(this.plan, d.id);
    if (!r) return feedback.toast("Keine freie Stelle zum Duplizieren.", "error");
    this.commit(r.plan);
    this.selection = { kind: "device", id: r.id };
  }

  connect(deviceId: string, inputId: string, link: Link | null) {
    this.commit(ops.connect(this.plan, deviceId, inputId, link));
  }

  autoConnect(deviceId: string, fromId: string) {
    const next = ops.autoConnect(this.plan, deviceId, fromId);
    if (next === this.plan || JSON.stringify(next.devices) === JSON.stringify(this.plan.devices)) {
      feedback.toast("Keine passenden freien Anschlüsse gefunden.");
      return;
    }
    this.commit(next);
  }

  /** Connects a complete outlet set to a target device. */
  connectGroup(fromId: string, portIds: string[], targetId: string) {
    const next = ops.connectGroup(this.plan, fromId, portIds, targetId);
    if (!next) feedback.toast("Der Abgang passt zu keinem Eingang dieses Geräts.", "error");
    else this.commit(next);
  }

  clear() {
    this.commit(ops.clearPlan(this.plan));
    this.select(null);
    this.placing = null;
  }

  setRail(field: number, row: number, patch: Partial<RailConfig>) {
    this.commit(ops.setRail(this.plan, field, row, patch));
  }

  swapRows(field: number, a: number, b: number) {
    if (this.commit(ops.swapRows(this.plan, field, a, b))) this.selection = { kind: "rail", field, row: b };
  }

  rename(name: string) {
    this.commit({ ...this.plan, name }, "name");
  }

  setInsertStatus(status: Plan["insertStatus"]) {
    if (!this.canEdit || status === this.plan.insertStatus) return;
    this.plan = { ...this.plan, insertStatus: status };
    this.schedule();
  }
}

export const editor = new Editor();
