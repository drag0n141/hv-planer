/** Routes and the app areas that every page links to. */
import type { IconName } from "./ui/Icon.svelte";

/**
 * Areas outside a single plan. Each one is reachable as `<path>` and, without closing
 * the open plan, as `/p/<id><path>`. A new area needs an entry here and a page in App.svelte.
 */
export const AREAS = [
  { name: "admin", path: "/admin", label: "Gerätekatalog", icon: "grid", adminOnly: true, quick: true, mcpOnly: false },
  { name: "users", path: "/admin/users", label: "Benutzer", icon: "users", adminOnly: true, quick: true, mcpOnly: false },
  { name: "keys", path: "/keys", label: "API-Schlüssel", icon: "key", adminOnly: false, quick: false, mcpOnly: true },
] as const satisfies readonly {
  name: string;
  path: string;
  label: string;
  icon: IconName;
  adminOnly: boolean;
  /** Also as a button in the header, not only in the menu. */
  quick: boolean;
  /** Only while the MCP server is switched on. */
  mcpOnly: boolean;
}[];

export type Area = (typeof AREAS)[number];

export type Route =
  | { name: "plans" }
  | { name: "plan"; id: number }
  /** plan: the plan that stays open underneath, if any */
  | { name: Area["name"]; plan: number | null }
  | { name: "notfound" };

export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "");
  if (!path) return { name: "plans" };
  const m = /^\/p\/(\d+)(\/.*)?$/.exec(path);
  const plan = m ? Number(m[1]) : null;
  if (plan != null && !m![2]) return { name: "plan", id: plan };
  const area = AREAS.find((a) => a.path === (m ? m[2] : path));
  return area ? { name: area.name, plan } : { name: "notfound" };
}

/** The plan that is open on this route, visible or underneath an area. */
export function planOf(route: Route): number | null {
  if (route.name === "plan") return route.id;
  return "plan" in route ? route.plan : null;
}
