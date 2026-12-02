// Pure helpers shared by scripts/import-rosters.mjs (no I/O, so they are unit-testable).

export const SYNC_LEVELS = [1, 2, 3, 4, 5, 5, 5, 5, 5, 5];

export function normalizeMemberSlug(displayName) {
  return displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export function catalogFromRows(rows) {
  return new Map(
    rows.map((pair) => [
      pair.id,
      {
        pairId: pair.id,
        label: pair.display_label,
        premiumCategory: pair.premium_category,
        imagePaths: Array.isArray(pair.image_paths) ? pair.image_paths.filter((value) => typeof value === "string") : []
      }
    ])
  );
}

export function deriveIsEx(rawValue, imagePaths = []) {
  const values = String(rawValue).split("|");
  const imageIndex = Number.parseInt(values[1] ?? "0", 10);
  if (Number.isNaN(imageIndex) || imageIndex < 0) return false;
  const selectedImagePath = imagePaths[imageIndex] ?? "";
  return selectedImagePath.includes("_EX");
}

export function parseRoster(displayName, payload, catalog) {
  const importedPairs = [];
  const unmatchedKeys = [];

  for (const [rawKey, rawValue] of Object.entries(payload)) {
    const pair = catalog.get(rawKey);
    if (!pair) {
      unmatchedKeys.push(rawKey);
      continue;
    }
    const values = String(rawValue).split("|");
    const syncLevelIndex = Number.parseInt(values[0] ?? "0", 10);
    importedPairs.push({
      pair_id: pair.pairId,
      sync_level: Number.isNaN(syncLevelIndex) ? 1 : SYNC_LEVELS[syncLevelIndex] ?? 1,
      is_ex: deriveIsEx(rawValue, pair.imagePaths),
      raw_value: String(rawValue)
    });
  }

  return {
    memberSlug: normalizeMemberSlug(displayName),
    displayName,
    importedPairs,
    unmatchedKeys: unmatchedKeys.sort((a, b) => a.localeCompare(b))
  };
}

export function isSyncPairsTrackerExport(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const entries = Object.entries(payload);
  if (!entries.length) return false;
  return entries.every(([key, value]) => {
    if (typeof key !== "string" || typeof value !== "string") return false;
    return /^\d+\|/.test(key) && value.includes("|");
  });
}

// Standard SQL string literal (standard_conforming_strings is on in Supabase).
export function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Hosted import runs as the database owner through the Management API. The public
// RPC only admits Discord-linked members importing their own roster, so the bulk
// importer calls the internal function with auth.uid() pinned to the gym's admin
// importer profile (recorded as roster_imports.imported_by).
export function buildRemoteImportSql(importerProfileId, roster, payload) {
  if (!UUID_RE.test(importerProfileId)) throw new Error(`Invalid importer profile id: ${importerProfileId}`);
  const claims = JSON.stringify({ sub: importerProfileId, role: "authenticated" });
  return [
    "begin;",
    `select set_config('request.jwt.claims', ${sqlLiteral(claims)}, true), set_config('request.jwt.claim.sub', ${sqlLiteral(importerProfileId)}, true);`,
    "select public.import_member_roster_internal(",
    `  ${sqlLiteral(roster.memberSlug)},`,
    `  ${sqlLiteral(roster.displayName)},`,
    `  ${sqlLiteral(JSON.stringify(payload))}::jsonb,`,
    `  ${sqlLiteral(JSON.stringify(roster.importedPairs))}::jsonb,`,
    `  ${sqlLiteral(JSON.stringify(roster.unmatchedKeys))}::jsonb`,
    ") as import_id;",
    "commit;"
  ].join("\n");
}

// Admin profile of the gym current_gym_id() resolves to for the database owner
// (first gym by created_at, id — repeated here because read-only API queries may not run as postgres);
// prefer a non-Discord (provisioned/bot) profile, as the README recommends.
export const REMOTE_IMPORTER_SQL = `
select p.id::text as id, p.display_name, g.id::text as gym_id, g.name as gym_name
from public.gyms g
join public.gym_members m on m.gym_id = g.id
join public.profiles p on p.id = m.profile_id
where g.id = (select g0.id from public.gyms g0 order by g0.created_at, g0.id limit 1)
  and p.app_role = 'admin'
order by exists (select 1 from auth.identities d where d.user_id = p.id and d.provider = 'discord'), m.joined_at, p.id
limit 1;`;
