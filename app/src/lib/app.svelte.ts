/** App-wide state: route, signed-in user, device catalog. */
import { api, session, type Me } from "./api";
import type { CatalogEntry } from "./domain/types";

export type Route = { name: "plans" } | { name: "plan"; id: number } | { name: "admin" } | { name: "users" } | { name: "notfound" };

function parse(pathname: string): Route {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) return { name: "plans" };
  if (parts[0] === "p" && /^\d+$/.test(parts[1] ?? "") && parts.length === 2) return { name: "plan", id: Number(parts[1]) };
  if (parts[0] === "admin" && parts.length === 1) return { name: "admin" };
  if (parts[0] === "admin" && parts[1] === "users" && parts.length === 2) return { name: "users" };
  return { name: "notfound" };
}

class App {
  route = $state<Route>(parse(location.pathname));
  me = $state<Me | null>(null);
  catalog = $state.raw<CatalogEntry[]>([]);
  /** Asks before leaving a page with unsaved changes. */
  guard: (() => boolean) | null = null;
  /** Session expired: show a notice instead of leaving the page and its changes. */
  expired = $state(false);
  /** Called after signing in again (e.g. to save pending changes). */
  onResume: (() => void) | null = null;

  constructor() {
    addEventListener("popstate", () => (this.route = parse(location.pathname)));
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

  go(path: string) {
    if (this.guard && !this.guard()) return;
    history.pushState(null, "", path);
    this.route = parse(location.pathname);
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
