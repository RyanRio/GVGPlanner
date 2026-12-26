# Other gyms' records

The **Records** page shows, for each battle of a Gym Battle, the fewest tickets anyone on record needed to clear it: another gym (`gym_clear_records`) or us (our battle reports). Choosing a battle lists every record of it, with teams, gear and video.

## What counts
- Only a full clear counts: `cleared` is true and the tickets of every run are known. Records seen in part are listed, never ranked.
- Fewest tickets wins, then ours, then fewest runs. Gear is shown and not corrected for: a gym with +40% move gear does more with the same team.
- Our tickets come from reported runs, so a run nobody reported is missing from them.
- Damage challenge runs don't belong here. Their enemies act less and can be flinched without limit.

## Import file
`npm.cmd run agent -- records-import <file.json> [--remote]` previews, and saves with `--apply`. A battle the same gym already has a record of is replaced. Clears with a problem are named and left out.

```json
{ "schemaVersion": 1, "clears": [ {
  "gymBattle": 5, "leader": "Blaine", "circuit": 15, "gym": "Example gym", "cleared": true,
  "gear": { "moveDamage": 40, "syncDamage": null, "seen": false },
  "video": "https://youtu.be/example", "videoAt": 754, "note": "",
  "runs": [ { "tickets": 3, "purpose": "attack", "team": ["<pair id>", "<pair id>", "?"],
    "damage": { "center": 1, "left": 1, "right": 1 }, "score": null, "rotation": "", "note": "" } ]
} ] }
```

- `runs`: every run on that battle, in play order. `circuit` is the overall circuit (Extra Battle 4 is 7).
- `null` is "not seen". `"?"` is a pair nobody could make out. `cleared: null` means only some runs were seen.
- `gear.seen` is false for an estimate.
- Keep record files out of this public repository.

## Players' videos
**Records > Videos** (`gym_player_videos`) lists battle videos by the type the enemies are weak to. Unlike the clears above, damage challenge runs belong here, marked as such: their damage doesn't compare with a Gym Battle's.

- Pasting a YouTube link fills in title and player. A link is saved in one spelling, so a video is listed once.
- Tickets are each run on the battle, in order: `1-2-3`. "Biggest run: 1 ticket" finds battles fought with 1-ticket runs alone.
- Damage and team are the main run's. Say in the note what the title doesn't: circuit, physical or special, whether it cleared.
