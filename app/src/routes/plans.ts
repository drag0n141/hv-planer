import { api } from "../lib/api";
import type { Plan } from "../lib/domain/types";

/** Creates a plan as a new server plan and returns its ID. */
export async function importAsCopy(plan: Plan): Promise<number> {
  const name = plan.name.trim() || "Unbenannter Plan";
  const created = await api.createPlan(name, { ...plan, name });
  return created.id;
}
