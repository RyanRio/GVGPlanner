#!/usr/bin/env bash
# A throwaway local Supabase in a cloud session, for a rehearsal (docs/REHEARSAL.md). Deletes the local database it finds and makes a new one.
# On a normal computer use `npx supabase start` instead.
# The cloud containers have no IPv6, which Realtime insists on listening with, so its image is changed to listen on IPv4.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "${CLAUDE_CODE_REMOTE:-}" = true ] || [ "${1:-}" = --anyway ] || { echo "This is for cloud sessions: it deletes the local database. Use --anyway if that is what you want."; exit 1; }
work=${REHEARSAL_DIR:-/tmp/gvg-supabase}
# Docker Hub: the other registries refuse or limit downloads here.
export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io
without=studio,storage-api,imgproxy,edge-runtime,logflare,vector,postgres-meta,mailpit,supavisor
supabase() { npx --yes supabase "$@"; }

docker info >/dev/null 2>&1 || { (dockerd >/tmp/dockerd.log 2>&1 &); for _ in $(seq 30); do docker info >/dev/null 2>&1 && break; sleep 1; done; }
supabase stop --no-backup --project-id gvgplanner >/dev/null 2>&1 || true
rm -rf "$work"; mkdir -p "$work"; cp -r supabase "$work/"
awk '/^\[/ { off = /^\[(storage|studio)\]/ } off && /^enabled = true/ { $0 = "enabled = false" } 1' supabase/config.toml > "$work/supabase/config.toml"

realtime="supabase/realtime:$(supabase services --workdir "$work" 2>/dev/null | awk '$1 == "supabase/realtime" { print $3 }')"
if [ ! -e /proc/net/if_inet6 ] && [ "$(docker image inspect -f '{{index .Config.Labels "gvg.ipv4"}}' "$realtime" 2>/dev/null)" != yes ]; then
  docker build -q -t "$realtime" - >/dev/null <<DOCKER
FROM $realtime
LABEL gvg.ipv4=yes
RUN sed -i 's/socket_opts: \[:inet6\]/socket_opts: [:inet]/' /app/releases/*/runtime.exs
DOCKER
fi
supabase start --workdir "$work" -x "$without" >/dev/null

if [ -e .env.local ] || [ -e .env.seed.local ]; then echo "Kept the .env files that are here. They have to point to http://127.0.0.1:54321."; else
  eval "$(supabase status --workdir "$work" -o env 2>/dev/null | grep -E '^(ANON_KEY|SERVICE_ROLE_KEY)=')"
  printf 'VITE_SUPABASE_URL=http://127.0.0.1:54321\nVITE_SUPABASE_ANON_KEY=%s\n' "$ANON_KEY" > .env.local
  printf 'SUPABASE_URL=http://127.0.0.1:54321\nSUPABASE_SERVICE_ROLE_KEY=%s\n' "$SERVICE_ROLE_KEY" > .env.seed.local
fi
echo "Ready: http://127.0.0.1:54321. Next: npm run seed:auth-local"
