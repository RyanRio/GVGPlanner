#!/usr/bin/env bash
# A throwaway local Supabase in a cloud session, for a rehearsal (docs/REHEARSAL.md). Deletes the local database it finds and makes a new one.
# On a normal computer use `npx supabase start` instead.
# Realtime can't start in the cloud containers, so it is left out and a stand-in takes the calls that the migrations and functions make to it.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "${CLAUDE_CODE_REMOTE:-}" = true ] || [ "${1:-}" = --anyway ] || { echo "This is for cloud sessions: it deletes the local database. Use --anyway if that is what you want."; exit 1; }
work=${REHEARSAL_DIR:-/tmp/gvg-supabase}
# Docker Hub: the other registries refuse or limit downloads here.
export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io
without=realtime,studio,storage-api,imgproxy,edge-runtime,logflare,vector,postgres-meta,mailpit,supavisor
supabase() { npx --yes supabase "$@"; }

docker info >/dev/null 2>&1 || { (dockerd >/tmp/dockerd.log 2>&1 &); for _ in $(seq 30); do docker info >/dev/null 2>&1 && break; sleep 1; done; }
supabase stop --no-backup --project-id gvgplanner >/dev/null 2>&1 || true
rm -rf "$work"; mkdir -p "$work"; cp -r supabase "$work/"
awk '/^\[/ { off = /^\[(realtime|storage|studio)\]/ } off && /^enabled = true/ { $0 = "enabled = false" } 1' supabase/config.toml > "$work/supabase/config.toml"
# The stand-in has to exist before the migrations, and the database before the stand-in.
mv "$work/supabase/migrations" "$work/migrations"; mv "$work/supabase/seed.sql" "$work/seed.sql"; mkdir "$work/supabase/migrations"; touch "$work/supabase/seed.sql"
supabase start --workdir "$work" -x "$without" >/dev/null
db() { docker exec -i -e PGPASSWORD=postgres supabase_db_gvgplanner psql -U "$1" -d postgres -v ON_ERROR_STOP=1 -qAt; }
db supabase_admin < scripts/rehearsal/realtime-stand-in.sql >/dev/null
rmdir "$work/supabase/migrations"; mv "$work/migrations" "$work/supabase/migrations"; mv "$work/seed.sql" "$work/supabase/seed.sql"
supabase migration up --local --workdir "$work" | tail -1
db postgres < "$work/supabase/seed.sql" >/dev/null

if [ -e .env.local ] || [ -e .env.seed.local ]; then echo "Kept the .env files that are here. They have to point to http://127.0.0.1:54321."; else
  eval "$(supabase status --workdir "$work" -o env 2>/dev/null | grep -E '^(ANON_KEY|SERVICE_ROLE_KEY)=')"
  printf 'VITE_SUPABASE_URL=http://127.0.0.1:54321\nVITE_SUPABASE_ANON_KEY=%s\n' "$ANON_KEY" > .env.local
  printf 'SUPABASE_URL=http://127.0.0.1:54321\nSUPABASE_SERVICE_ROLE_KEY=%s\n' "$SERVICE_ROLE_KEY" > .env.seed.local
fi
echo "Ready: http://127.0.0.1:54321. Next: npm run seed:auth-local"
