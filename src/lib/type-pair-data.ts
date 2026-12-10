import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";
import type { TypePairEntry } from "./type-pair-catalog";

type CatalogRow = { useful_type: string; pair_id: string; damage_category: string; notes: string; extra_roles: string[] | null };

export async function fetchTypePairCatalog(): Promise<TypePairEntry[]> {
  if (!supabase) throw new Error("Supabase is not configured.");
  // Catalogs may exceed the API's default 1,000-row limit.
  const entries: TypePairEntry[] = [];
  const guest = guestSnapshot();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = guest ? { data: guest.typePairs.slice(offset, offset + 1000) as CatalogRow[], error: null } : await supabase
      .from("gym_type_pair_catalog")
      .select("useful_type,pair_id,damage_category,notes,extra_roles")
      .order("useful_type")
      .order("pair_id")
      .range(offset, offset + 999);
    if (error) throw new Error(error.message);
    entries.push(
      ...data.map((entry) => ({
        usefulType: entry.useful_type,
        pairId: entry.pair_id,
        damageCategory:
          entry.damage_category as TypePairEntry["damageCategory"],
        notes: entry.notes,
        extraRoles: ((entry.extra_roles ?? []) as string[]).filter(
          (r): r is "sub_dps" | "rebuff" => r === "sub_dps" || r === "rebuff",
        ),
      })),
    );
    if (data.length < 1000) return entries;
  }
}
export async function saveTypePairCatalog(entries: TypePairEntry[]) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("save_type_pair_catalog", {
    p_entries: entries.map((entry) => ({
      useful_type: entry.usefulType,
      pair_id: entry.pairId,
      damage_category: entry.damageCategory,
      notes: entry.notes,
      ...(entry.extraRoles ? { extra_roles: entry.extraRoles.filter((r) => r !== entry.damageCategory) } : {}),
    })),
  });
  if (error) throw new Error(error.message);
}
export async function deleteTypePairCatalog(entry: TypePairEntry) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.rpc("delete_type_pair_catalog", {
    p_useful_type: entry.usefulType,
    p_pair_id: entry.pairId,
  });
  if (error) throw new Error(error.message);
}
