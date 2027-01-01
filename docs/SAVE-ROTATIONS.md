# Saving rotations from the command line

`npm.cmd run agent -- rotation-save <file.json>` plays a rotation the way the site does, says what it does to the stage, and saves it as a new
entry in the Rotations list. It is for rotations with one attack and for those with several (a 1-1, a 1-2). It needs a BattlePlanner checkout
and `npm.cmd run battle:data`.

- It never changes a rotation that is saved already. A name that is taken is refused.
- A move that isn't possible, or an MP that isn't there, stops it. Nothing is left out quietly.
- Without `--apply` it is only a preview. Saving on the hosted project (`--remote --apply`) needs the OK of whoever asked for it.
- `--challenge "No. 6"` picks a Gym Battle other than the current one, such as a draft.

## The file

```json
{
  "name": "Electric 1-1 for C6",
  "leader": "Poison",
  "circuit": 6,
  "tried": false,
  "folder": "Tests",
  "attacks": [
    {
      "name": "Electric 1-1 for C6, first",
      "tickets": 1,
      "cheer": false,
      "team": [
        { "pairId": "065|0145", "moveLevel": 5, "gridCellIds": [1, 2, 3], "luckySkillId": 10159 },
        "067|0642",
        "084|0025|2"
      ],
      "moves": "Blue Discharge, Red TM (I Better)\n\nBlue sync, Hilbert Wildbolt, Red Original, Blue TM (Glory) (lucky: MP)"
    }
  ]
}
```

- `leader`: slot, name or weakness type. `folder` is optional and has to exist. `tried: true` when somebody played it in game; otherwise the
  list marks it as calculated.
- `team`: pair ids of SyncPairsTracker. A pair without `gridCellIds` follows the gym's build. `at` (1 to 10) is the level a variant is played at ([ROTATIONS.md](ROTATIONS.md)).
- `moves`: the text the site copies, or a list of moves. Line breaks and Moves Up Next don't matter. More words of a move's name are fine
  ("Red The Original Thunder"), and " on left" or " on right" aims at a side. A list can also hold steps with the engine's `actorId` and
  `actionId`, as the rotation search gives them, with their `selected` effects.
- After a move, in brackets: `(lucky: MP)` counts on an effect that only happens by chance, by a part of its text, and `(note: slow)` keeps a note. `(MP trick)` from copied text is left out: it is worked out again.
  `(let the sun wear off)` marks weather that is only there to end the boss's own: no damage of that attack counts it.
- With several attacks each needs a `name`, and each starts from what the ones before it leave. The attacks don't show in the list on their own.
- `gear` of an attack: `{ "name": ..., "slots": [...] }`, the gear the rotation is played with. Left out, it is the gym's for the team.
- With one attack, `setup` can say what the enemies have beforehand (`EnemySetupState` in `src/lib/battle-engine-bridge.ts`).

## For the Damage Challenge

`"mode": "dc"` saves a run of the [Damage Challenge](ROTATIONS.md#damage-challenge). `leader` is its type, such as `"Grass"`. It has one attack without
`tickets`, `setup` or `cheer`, and no `circuit` or `folder`. Example: `scripts/lib/fixtures/damage-challenge-grass.json`.

## Full clears of saved rotations

`npm.cmd run agent -- clear-save <file.json>` saves which rotations clear a battle, in order. It only points to them: one that is improved later is
better in every clear with it. The file holds one clear or a list:

```json
[
  { "leader": "Rock", "circuit": 10, "noPhysical": true, "attacks": ["Rock, 1 ticket, opener", "Rock, 3 tickets"] }
]
```

- `attacks`: ids or names of saved rotations. One attack is a clear too.
- `name` is optional. Left out, it is the battle, the lowest move level and the tickets: *Rock, C10 no physical, 5/5, 1-3*. Keep to that, so the
  list can be read at a glance.
- `noPhysical: true` also plays it without physical damage, for a battle whose rule may be that.
- A clear that leaves the stage standing, has an attack that isn't needed, or is saved already stops the whole file. It says when one counts on luck.
- Members with less investment need clears of their own: 3/5 rotations for a 3/5 clear, never a 5/5 one next to them.
  Each rotation is played at the move levels it was made for.

Save a new rotation with `rotation-save` first. Use a rotation with several attacks there only when its attacks are of no use anywhere else.

## Without a sign-in

A cloud session has no `bot/.env`, so it can't sign in. With a file of `challenge-export` it can still check, and write the SQL that saves:

```
npm run agent -- rotation-save r.json --battles no6.json
npm run agent -- rotation-save r.json --battles no6.json --sql out.sql --by <profile id>
```

`clear-save` takes `--battles`, `--sql` and `--by` too, and `--saved <file>` with what is saved: `{ "rotations": [...], "clears": [...] }`, rows of
`gym_battle_simulations` and `gym_attack_chains`.

Here the gym's own builds aren't known, so give every pair its grid. Each statement saves everything or nothing and answers `saved` or
`NOT SAVED`. It writes to the live database, so run it once, and only after an OK.
