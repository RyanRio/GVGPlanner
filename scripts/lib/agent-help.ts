// The help of scripts/gvg-agent.ts. Every command is listed here: a name that isn't is refused before signing in, and
// scripts/lib/docs.test.mjs checks that docs/AGENT-CLI.md has them all.
export const HELP = `GVGPlanner command line tool, for the current Gym Battle. Local Supabase by default; --remote for the hosted
project. Writes need --apply. One command only: help <command>. Guide: docs/AGENT-CLI.md

READ
  status                                 leaders, next circuit, plan version, ticket use (goal vs tentative)
  show --leader L [--circuit C | --from C --to C]   planned attempts per battle
  rules --leader L                       battle rule (parameter) for every circuit
  schedule [--from-day D]                per event day: how far each leader gets on tickets, availability
                                         and the daily attack limit,
                                         and what stops it (days are automatic; a hand-set day is a floor)
  outlook                                same as the Outlook tab: gym-wide current circuit (the gate), its
                                         open battles, the next circuit's runs per leader, tickets per member
  members [--search text]                gym members (id = what attempts use)
  reports [--member M] [--leader L] [--circuit C]
                                         reported runs: tickets (planned vs reported), HP left, damage, team
  pairs <search>                         find canonical pair ids (label/trainer/pokemon/type)
  owners <pairId,pairId,...>             who owns each pair, and who owns all of them
  teams [--leader L] [--type T] [--purpose P] [--member M]
                                         team library + who can field each team (--type T: teams for T
                                         or all types; --member: only teams M can field)
  coverage --leader L [--from C]         per rule: attack teams that fit and members who field them,
                                         then the setup/cheer teams for that leader
  challenge-export [--out file] [--challenge "No. 6"]
                                         write the current challenge, or the one named (battles per circuit × leader with
                                         enemy HP/stats/passives/rules, tickets, flagged pairs; no member
                                         data) for BattlePlanner. Default file: exports/gvg-challenge.json
                                         (--json prints it instead)

WITHOUT A SIGN-IN  (from the battle data of npm.cmd run battle:data)
  kit <pair id | search> [--grid]        what a pair can do, from the game data: moves with gauge, MP and text, sync move, passives,
                                         superawakening, lucky skills. --grid adds every grid cell with its id, cost and
                                         move level, for a rotation-save file

NEXT BATTLE  (preview; add --apply to save)
  challenge-draft <file.json>            create a preparation draft for the next Gym Battle from its in-game
                                         notice (types, start, notes; e.g. scripts/data/no6-draft.json). Leaders
                                         are named by weakness ("Ice-Weak") and HP is assumed from the battle in
                                         statsFrom until the datamine is imported. The current challenge stays
                                         current.

ROTATIONS  (preview; add --apply to save)
  rotations [--leader L] [--circuit C] [--clears] [--search text] [--challenge "No. 6"]
                                         the saved rotations of a Gym Battle with their ids, as the site groups them: each
                                         leader's full clears by circuit and level, then every team with its single
                                         attacks. --clears: only the full clears
  rotations --dc                         those for the Damage Challenge, by type; rotation-show takes --dc too
  rotation-show <id | name> [--file out.json] [--challenge "No. 6"]
                                         play a saved rotation and print its moves and result; --file writes it as a file for
                                         rotation-save, to change and save under another name
  rotation-save <file.json> [--challenge "No. 6"]
                                         play a rotation with one or more attacks as the site does, say what it does
                                         to the stage, and save it as a new entry (docs/SAVE-ROTATIONS.md). Never
                                         changes a saved rotation. A move that isn't possible stops it.
                                         A file with "mode": "dc" is for the Damage Challenge
  rotation-save <file.json> --battles <challenge-export.json> [--sql out.sql --by <profile id>]
                                         the same without a sign-in: only the check, or also one SQL statement that saves
                                         it, for a cloud session that reaches the database another way
  clear-save <file.json> [--challenge "No. 6"]
                                         play one or more full clears made of rotations that are saved already, and save
                                         them (docs/SAVE-ROTATIONS.md). One that doesn't clear, or has an attack too many,
                                         stops it
  clear-save <file.json> --battles <challenge-export.json> --saved <saved.json> [--sql out.sql --by <profile id>]
                                         the same without a sign-in

OTHER GYMS' RECORDS  (preview; add --apply to save)
  records-import <file.json>             other gyms' clears (docs/CLEAR-RECORDS.md). A battle the same gym already has
                                         a record of is replaced.

PLAN WRITES  (preview; add --apply to save)
  tickets [--release all|daily|auto] [--per-day N | --no-per-day] [--member M]
                                         when tickets arrive (all 30 on day 1, 12 then 3 a day, or by event
                                         date) and the most attacks a player is given per day
                                         (--no-per-day: back to the default; --member: only for that player)
  goal [--circuit N | --clear] [--circuits M]
                                         last committed circuit (later ones are tentative: own ticket
                                         totals, scheduled with leftover tickets) and circuits shown
  set --leader L --circuit C --attempt SPEC [--attempt SPEC ...] [--notes text]
                                         replace the battle's unreported attempts
  add --leader L --circuit C --attempt SPEC [--position N] [--forward]
                                         append (or insert at N); --forward also fills later same-rule circuits
  remove --leader L --circuit C --position N
  clear --leader L --circuit C           delete an unreported battle
  protect|unprotect --leader L --circuit C
  notes --leader L --circuit C --text "..."
  notes-replace --find TEXT [--replace TEXT] [--leader L]
                                         find/replace in attempt notes (keeps attempts, ids and protection)
  fill --leader L --circuit C [--through T] [--rules same|all|"rule;rule"] [--overwrite]
                                         copy C forward (default: same rule, to last circuit,
                                         skipping protected battles and battles with reports)
  batch <ops.json>                       many ops, one save; JSON array of
                                         {"op":"set|add|remove|clear|protect|notes|fill", "leader":..., "circuit":..., ...}

REPORT CORRECTIONS  (preview; add --apply to save)
  report-dump                            every report of the Gym Battle by battle, with ids and starting HP, as JSON
  report-patch <file.json>               change reports by id, or add missing ones: [{"id": ..., fields to change} |
                                         {"new": true, "leaderSlot", "circuit", "memberId", "purpose", "tickets", "day", "team", "hp",
                                         "cleared"}]. Several entries for one report become one save.

TEAM WRITES  (preview; add --apply to save)
  team-save --name N --type T --pairs id,id,id [--alt 2=id,id] [--leader L | --this-challenge]
            [--purpose attack|setup|cheer] [--est 3=12.5/6] [--notes text] [--id existingId]
            type = weakness types the team is for: one ("Rock"), a comma list ("Rock,Ground") or
            "all" (every leader; an attack team for all types is off-type). Same name/--id updates
            that team; --type may then be left out to keep its types.
            --est tickets=centerM/sideM (millions). --alt slot=alternate ids (slot 1–3).
  estimates-clear --team id|name[,id|name ...] [--tickets 1,2,3]
                                         remove manual estimates (all ticket counts unless --tickets);
                                         the team then shows recorded damage or "unknown"

AVAILABILITY  (timezones, notes, free/busy/tentative entries; same data as /gvg online)
  availability [--member M]              everyone's timezone, status now and live entries
  availability-import <file.json>        preview; --apply saves. File: {"members":[{"member":"ryan",
            "timezone":"America/Los_Angeles","note":"...","entries":[{"kind":"free|busy|tentative",
            "days":[1,2,3,4,5]|null,"startDate":"YYYY-MM-DD","endDate":...,"startTime":"18:00",
            "endTime":"24:00"} | {"kind":...,"startAt":ISO,"endAt":ISO}]}]}
            Replaces each listed member's previously imported entries; Discord-added ones are kept.

ATTEMPT SPEC   member:purpose:tickets[:day][:team]
  purpose attack|setup, tickets 1–3, day 1–7 or "-",
  team = pairId,pairId,pairId   or   @Team name   (uses the pairs that member fields)
  e.g.  alice:attack:2:3:@Water hitters     bob:setup:1:-:001|0025,012|0130

L = leader slot number, leader name, or weakness type.  Add --json to read commands for JSON.`;

const lines = HELP.split("\n");
const start = (line: string) => /^ {2}([a-z][a-z-]*(?:\|[a-z-]+)*)(?= |$)/.exec(line)?.[1].split("|") ?? [];
/** Where the list of commands ends and the notes about their arguments begin. */
const notes = lines.findIndex((l) => l.startsWith("ATTEMPT SPEC"));
export const COMMANDS: string[] = [...new Set(lines.slice(0, notes).flatMap(start))];

/** The part of the help about one command, with the notes it needs; null when there is no such command. */
export function helpFor(command: string): string | null {
  const out: string[] = [];
  let mine = false;
  for (const line of lines.slice(0, notes)) {
    const names = start(line);
    if (names.length || !line.startsWith(" ")) mine = names.includes(command);
    if (mine) out.push(line);
  }
  if (!out.length) return null;
  const text = out.join("\n");
  return [text, ...(text.includes("SPEC") ? ["", ...lines.slice(notes, -2)] : []), ...(/ L\b/.test(text) ? ["", lines.at(-1)!] : [])].join("\n").trimEnd();
}

const distance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, up, j) => [...next, j === 0 ? i : Math.min(up + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))], []);
  return row[b.length]!;
};
/** Commands somebody may have meant. */
export function similarCommands(command: string): string[] {
  const near = COMMANDS.map((name) => ({ name, d: name.includes(command) || command.includes(name) ? 1 : distance(command, name) }));
  return near.filter(({ d }) => d <= 2).sort((a, b) => a.d - b.d).slice(0, 4).map(({ name }) => name);
}
