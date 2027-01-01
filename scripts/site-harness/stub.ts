const w = window as any, db: any = {};
const q = (table: string, first?: any): any => {
  let act = "select", row: any, one = false; const tests: ((r: any) => boolean)[] = [];
  const all = () => (db[table] ??= [...(w.seed?.[table] ?? [])]);
  const done = () => {
    if (first !== undefined) return { data: first, error: null };
    const hit = all().filter((r: any) => tests.every((t) => t(r)));
    if (act === "insert") { const made = [row].flat().map((x) => ({ id: `${table}-${Math.random()}`, ...(x.reference ? { gvgplanner: x.reference.gvgplanner } : {}), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), guest_name: null, ...x })); db[table] = [...made, ...all()]; return { data: made, error: null }; }
    if (act === "update") { hit.forEach((r: any) => Object.assign(r, row)); return { data: hit, error: null }; }
    if (act === "delete") { db[table] = all().filter((r: any) => !hit.includes(r)); return { data: hit, error: null }; }
    return { data: hit, error: null };
  };
  const p: any = new Proxy({}, { get: (_t, k) => {
    if (k === "then") return (ok: any) => { const r = done(); ok(one && r.data ? { ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data } : r); };
    if (k === "insert" || k === "update" || k === "upsert") return (r: any) => { act = k === "upsert" ? "insert" : k; row = r; return p; };
    if (k === "delete") return () => { act = "delete"; return p; };
    if (k === "single" || k === "maybeSingle") return () => { one = true; return p; };
    if (k === "eq") return (c: string, v: any) => { tests.push((r) => !(c in r) || r[c] === v); return p; };
    if (k === "range") return (a: number) => { if (a > 0) tests.push(() => false); return p; };
    return () => p; } });
  return p;
};
export const hasSupabaseEnv = true;
const session = w.role === "out" ? null : { user: { id: "me" } };
export const supabase: any = { from: (t: string) => q(t), rpc: (name: string) => q(name, w.rpc[name] ?? null),
  auth: { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({ error: null }) },
  realtime: { setAuth: async () => {} },
  channel: () => { const c: any = { on: () => c, subscribe: () => c, track: async () => {}, untrack: async () => {}, send: async () => {}, presenceState: () => ({}), unsubscribe: () => {} }; return c; }, removeChannel: () => {} };
