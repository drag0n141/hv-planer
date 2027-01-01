/** App-wide state: route, signed-in user, device catalog. */
import { api, session, type Me } from "./api";
import type { CatalogEntry } from "./domain/types";
import { AREAS, parseRoute, planOf, type Area, type Route } from "./nav";

class App {
  route = $state<Route>(parseRoute(location.pathname));
  /** The open plan; it stays loaded while an area is shown on top of it. Derived, so it only changes with the plan. */
  planId = $derived(planOf(this.route));
  me = $state<Me | null>(null);
  catalog = $state.raw<CatalogEntry[]>([]);
  /** Saves the open plan before it is closed; false = stay on the page. */
  beforeLeave: (() => Promise<boolean>) | null = null;
  /** Help or about dialog, available on every page. */
  info = $state<null | "help" | "about">(null);
  /** Session expired: show a notice instead of leaving the page and its changes. */
  expired = $state(false);
  /** Called after signing in again (e.g. to save pending changes). */
  onResume: (() => void) | null = null;

  constructor() {
    addEventListener("popstate", () => (this.route = parseRoute(location.pathname)));
    session.onExpired = () => {
      // Before the first load there is nothing to lose: go to the login as usual.
      if (!this.me) return false;
      this.expired = true;
      return true;
    };
    // Back here after signing in in another tab: check whether we can continue.
    addEventListener("focus", () => void this.checkSession());
    document.addEventListener("visibilitychange", () => !document.hidden && void this.checkSession());
  }

  async checkSession() {
    if (!this.expired) return;
    try {
      this.me = await api.me();
      this.expired = false;
      this.onResume?.();
    } catch {
      /* still signed out */
    }
  }

  /** Areas the signed-in user may open. */
  get areas(): Area[] {
    return AREAS.filter((a) => (!a.adminOnly || this.me?.admin) && (!a.mcpOnly || this.me?.mcp));
  }

  async go(path: string) {
    const closesPlan = this.planId != null && planOf(parseRoute(path)) !== this.planId;
    if (closesPlan && this.beforeLeave && !(await this.beforeLeave())) return;
    history.pushState(null, "", path);
    this.route = parseRoute(location.pathname);
  }

  /** Opens an area. An open plan stays loaded with its view, selection and undo history. */
  openArea(area: Area) {
    if (this.route.name !== area.name) void this.go((this.planId == null ? "" : `/p/${this.planId}`) + area.path);
  }

  /** From an area back to the open plan, otherwise to the plan list. */
  closeArea() {
    void this.go(this.planId == null ? "/" : `/p/${this.planId}`);
  }

  async logout() {
    if (this.beforeLeave && !(await this.beforeLeave())) return;
    await api.logout().catch(() => {});
    location.assign("/login?loggedout=1");
  }

  async load() {
    [this.me, this.catalog] = await Promise.all([api.me(), api.catalog()]);
  }

  async reloadCatalog() {
    this.catalog = await api.catalog();
  }

  /** Devices for the palette: visible entries grouped by category, in catalog order. */
  get palette(): { category: string; items: CatalogEntry[] }[] {
    const groups: { category: string; items: CatalogEntry[] }[] = [];
    for (const e of this.catalog) {
      if (e.hidden) continue;
      let g = groups.find((x) => x.category === e.category);
      if (!g) groups.push((g = { category: e.category, items: [] }));
      g.items.push(e);
    }
    return groups;
  }
}

export const app = new App();
