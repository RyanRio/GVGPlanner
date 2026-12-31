// gym_rotation_variants: which rotations are variants of one another. The rotations themselves stay as they are.
import { guestSnapshot } from "./guest";
import type { VariantRow } from "./rotation-variants";
import { supabase } from "./supabase";

const table = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase.from("gym_rotation_variants"); };

/** Oldest first; null: this database can't keep them yet. */
export async function fetchRotationVariants(): Promise<VariantRow[] | null> {
  if (guestSnapshot()) return [];
  const { data, error } = await table().select("rotation, variant_of").order("created_at").order("rotation");
  if (error?.code === "PGRST205") return null;
  if (error) throw error;
  return (data as { rotation: string; variant_of: string }[]).map((r) => ({ rotation: r.rotation, variantOf: r.variant_of }));
}

/** Writes first: were it to stop halfway, nothing has lost its group. */
export async function saveRotationVariants({ write = [], remove = [] }: { write?: readonly VariantRow[]; remove?: readonly string[] }) {
  if (write.length) {
    const { error } = await table().upsert(write.map((r) => ({ rotation: r.rotation, variant_of: r.variantOf })), { onConflict: "gym_id,rotation" });
    if (error) throw error;
  }
  if (remove.length) {
    const { error } = await table().delete().in("rotation", [...remove]);
    if (error) throw error;
  }
}
