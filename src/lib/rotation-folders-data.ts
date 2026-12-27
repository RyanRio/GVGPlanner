// gym_rotation_folders and gym_rotation_folder_entries: the folders the gym made for its rotations. Guests read neither.
import type { OwnFolder } from "../../shared/rotation-folders.mjs";
import { guestSnapshot } from "./guest";
import { supabase } from "./supabase";

const need = () => { if (!supabase) throw new Error("Supabase is not configured."); return supabase; };
type FolderRow = { id: string; name: string; first_circuit: number | null; last_circuit: number | null; created_by: string | null; guest_id: string | null; gym_rotation_folder_entries: { rotation: string }[] };
export type FolderInput = Pick<OwnFolder, "name" | "firstCircuit" | "lastCircuit">;

/** null: this database has no folders yet, so there is only one per type. */
export async function fetchRotationFolders(): Promise<OwnFolder[] | null> {
  if (guestSnapshot()) return [];
  const { data, error } = await need().from("gym_rotation_folders").select("id, name, first_circuit, last_circuit, created_by, guest_id, gym_rotation_folder_entries(rotation)");
  if (error?.code === "PGRST205") return null;
  if (error) throw error;
  return (data as FolderRow[]).map((f) => ({ id: f.id, name: f.name, firstCircuit: f.first_circuit, lastCircuit: f.last_circuit, createdBy: f.created_by, guest: f.guest_id !== null, rotations: f.gym_rotation_folder_entries.map((e) => e.rotation) }));
}

/** Makes a folder, or changes the one with this id. */
export async function saveRotationFolder({ name, firstCircuit, lastCircuit }: FolderInput, id: string | null): Promise<string> {
  const row = { name, first_circuit: firstCircuit, last_circuit: lastCircuit }, table = need().from("gym_rotation_folders");
  const { data, error } = await (id ? table.update(row).eq("id", id) : table.insert(row)).select("id").single();
  if (error) throw error.code === "23505" ? new Error(`There is already a folder called "${name}".`) : error;
  return (data as { id: string }).id;
}

export async function deleteRotationFolder(id: string) {
  const { data, error } = await need().from("gym_rotation_folders").delete().eq("id", id).select("id");
  if (error) throw error;
  if (!data.length) throw new Error("Only an admin or whoever made the folder can delete it.");
}

/** Puts a rotation in a folder or takes it out. */
export async function fileRotation(folderId: string, rotation: string, filed: boolean) {
  const table = need().from("gym_rotation_folder_entries"), row = { folder_id: folderId, rotation };
  const { error } = await (filed ? table.upsert(row, { ignoreDuplicates: true }) : table.delete().match(row));
  if (error) throw error;
}
