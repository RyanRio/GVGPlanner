// The whole site with stub.ts in place of Supabase.
import base from "../../vite.config";
import { resolve } from "node:path";
export default (env: any) => { const c: any = (base as any)(env); c.plugins.push({ name: "stub", enforce: "pre", resolveId(id: string) { if (/(^|\/)supabase$/.test(id) && !id.includes("@")) return resolve("scripts/site-harness/stub.ts"); } }); return c; };
