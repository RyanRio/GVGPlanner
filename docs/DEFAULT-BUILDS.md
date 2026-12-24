# Default gym builds

When a gym admin saves a team, each of its pairs (alternates too) that has no gym build with a sync grid gets one named **Default build**. For teams saved earlier, the team library and the Builds page offer **Add default builds**. Builds that people saved are never changed; if the gym already has a default build without a grid, it stays the default.

A default build is a normal `gym_member_builds` row without a member, so everything that reads gym builds uses it. It has the grid, 20/20 potential, level 200 and, for damage dealers, the lucky skill Super Powered 3. Move level, EX, EX role and superawakening stay each member's own.

`shared/default-grid.mjs` works the grid out for 5/5 (70 energy):

- **Damage dealers** get the grid that raises one sync move plus two of the best moves most, with BattlePlanner's engine, the prepared state of `docs/IDEAL-DAMAGE.md`, no partners and no superawakening. Attacks of the pair's other forms count (`docs/IDEAL-DAMAGE.md`, Forms), and no move counts more often than its MP allows: the next best one has the second use then. Left-over energy goes to whatever else helps.
- **Support pairs** get cells by rough rules: effects for the whole team first, then move gauge and MP, then rebuffs and effects on opponents, then healing and protection. These need a person's check, and the build's note says so.

The Pair Catalog decides which of the two a pair is; a pair it doesn't list goes by its role.

The cells are stored most valuable first. `pruneSelection` (`shared/sync-grid.mjs`) cuts the grid to a lower move level and keeps the best cells; the damage check and simulator do this for members below 5/5.
