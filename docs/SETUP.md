# Setup

## On your computer

1. Install Node 22.12 or newer (23.6 or newer for the bot's damage commands), Docker Desktop and the Supabase CLI.
2. `git submodule update --init vendor/battleplanner`. Without it the site works, but has no damage figures.
3. `npm.cmd install`, then `npx supabase start`.
4. Create `.env.local` with the API URL and publishable key that `npx supabase status` prints:
   ```
   VITE_SUPABASE_URL=http://127.0.0.1:54321
   VITE_SUPABASE_ANON_KEY=<publishable key>
   ```
   and `.env.seed.local` with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Both are gitignored. The service key belongs only there and in the bot's environment, never in a `VITE_` variable.
5. Create the database and its users:
   ```powershell
   npm.cmd run seed:catalog                      # only when the pair list changed
   npx supabase db reset --local --yes           # a new database; "migration up --local" for an existing one
   npm.cmd run seed:auth-local
   ```
6. `npm.cmd run dev`.

The local users are `member@gvgplanner.local`, `admin@gvgplanner.local` and `guest@gvgplanner.local`; `scripts/seed-local-auth.mjs` has their passwords. They only exist on local databases.

In development the app calls Supabase through `/supabase` on its own address, so phones on the same network and embedded browsers can use it. `VITE_SUPABASE_DIRECT=true` calls `VITE_SUPABASE_URL` directly.

**Battle data.** `npm.cmd run battle:data` copies BattlePlanner's data to `public/battle-data/` (gitignored). `dev` and `build` do it by themselves. BattlePlanner is looked for in `BATTLEPLANNER_ROOT`, then `vendor/battleplanner`, then a sibling folder. A build without any of them empties the folder; run the command again after fixing that.

## The hosted site

Cloudflare builds `main` with `npm run build` and deploys it with `wrangler deploy` and `wrangler.jsonc`: `dist/` as static files plus a small Worker for the Discord Activity. The build needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` of the hosted project, and the BattlePlanner submodule.

**Migrations** are never applied by a deploy. Apply them to the hosted project first when a change needs them (`npx supabase db push`), with the admin's OK. Each migration's own header says what it expects.

**The bot** runs on its own computer and is updated separately: [bot/README.md](../bot/README.md).

### Sign in with Discord

1. Apply the migrations, and create the gym, its roster entries and a dedicated reporting profile with an admin membership. Set up the bot against the same project and link the players with `/gvg link`.
2. In the Discord Developer Portal, add the callback URL that Supabase's Discord provider settings show. Enable Discord in Supabase Auth with the application's OAuth client ID and secret, and allow first-time sign-ins to create accounts. Gym data still needs a roster link.
3. In Supabase Auth, set the site URL and allow the site's redirect URL. Test a normal sign-in and a direct `?plan=` link.
4. To make someone an admin: once they have signed in, check their Discord ID in Supabase Auth and set `public.profiles.app_role` to `admin`. Admins need a roster link too.

Members can sign in while the bot is offline.

### The shared guest login

1. In Supabase, keep the Email provider enabled and add a user under Authentication (auto-confirm). The address needs no mailbox.
2. Paste [scripts/provision-guest.sql](../scripts/provision-guest.sql) into the SQL editor, change the email there and run it. Don't save the real email or password in the repository.

Everyone who shares the account can change its password. If that happens, or to end access, set a new one in the SQL editor:

```sql
update auth.users set encrypted_password = extensions.crypt('NEW PASSWORD', extensions.gen_salt('bf')) where email = 'guest@example.com';
```

What guests see: [ACCESS.md](ACCESS.md).

## Working from a cloud session

A cloud copy has no `.env` files, no running local Supabase and none of the members' rosters. What works there:

- The build, `npm test`, and the parts of the command line tool that need no sign-in ([AGENT-CLI.md](AGENT-CLI.md), *Without a sign-in*).
- `git submodule update --init vendor/battleplanner`. The full datamine submodule isn't needed for the build; a test that reads it is skipped or fails without it.
- A throwaway local database: `scripts/rehearsal/local-supabase.sh` ([REHEARSAL.md](REHEARSAL.md)).
- Reading the hosted database through the Supabase connector. Anything that writes there needs the admin's OK.
