# Site harness

The whole site with a made-up gym instead of Supabase, for looking at pages and checking them at any width. It never reaches a real project.

1. Put `pairs.json`, `rows.json`, `teams.json` and `records.json` in `exports/site-harness/` (gitignored: they hold the gym's teams and other gyms' records). In a project thread they are in `/mnt/project-files/site-text/harness/`.
2. `npm.cmd run site:harness`, then open `http://localhost:5199/scripts/site-harness/index.html?as=admin` (or `member`, `guestlink`, `guest`, `out`).
3. `npm.cmd run site:check -- --as member --width 390 --out exports/shots` opens every page and reports, per page:

- **wide**: runs past the right edge of the screen. **scroll**: scrolls sideways inside itself.
- **taps**: buttons, links and fields smaller than 32 px. **tiny**: text under 11 px. **cut**: text cut off with "…".
- **zoom**: fields with text under 16 px, which make an iPhone zoom in when touched.

`--only "Battle Plan|Teams"` limits the pages, `--dark` uses the dark theme and `--strict` fails on errors, wide pages and zooming fields. Widths up to 720 px are tried as a phone (touch).
Restart the harness after `npm run build`: it recreates the battle data, which the running one no longer finds.
Playwright isn't a dependency of this repo; the check uses the one installed on the machine.
