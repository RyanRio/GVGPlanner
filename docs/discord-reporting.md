# Discord reporting integration contract

The planner's reporting backend is implemented as authenticated Supabase HTTP RPCs. The website already uses these routes. The Rampardos worker is implemented in [bot/](../bot/README.md), with private service-role bridge RPCs, identity links, and verified Discord actor audit. It is **not started or registered** yet; the guild/channel configuration still needs review.

## Available HTTP operations

All requests use the Supabase API URL, `apikey` header, and an `Authorization: Bearer <access token>` header. Reads honor gym-scoped RLS. Writes require an authenticated admin profile. Never put a service-role key, bot token, or admin session in browser assets or Discord messages.

### Read current plan and results

`POST /rest/v1/rpc/read_battle_workspace`

```json
{"p_challenge_id":"<challenge UUID>"}
```

Returns one consistent snapshot of plan settings, ordered cells, and current report revisions. Raw database fields use snake_case; attempts within cells use the camelCase fields shown in the application types. The result has `plan`, `cells`, and `reports` properties. An unavailable challenge returns null.

### Record or correct an attempt

`POST /rest/v1/rpc/record_battle_report`

```json
{
  "p_challenge_id":"<challenge UUID>",
  "p_report_id":"<stable report UUID>",
  "p_expected_revision":0,
  "p_report":{
    "attemptId":"<planned attempt UUID or new UUID for unplanned work>",
    "leaderSlot":1,
    "circuit":7,
    "memberId":"<canonical roster member slug>",
    "purpose":"attack",
    "tickets":2,
    "day":3,
    "team":["<SyncPairsTracker pair ID>"],
    "status":"completed",
    "cleared":false,
    "hp":{"center":120000,"left":0,"right":null},
    "notes":"Discord report; right HP unknown"
  }
}
```

The response is the new revision. Retrying the same report UUID, previous revision, and identical payload is idempotent. Different reports for the same attempt are rejected. Corrections use the existing report UUID and its current revision. A stale correction fails with HTTP 409 (SQLSTATE `PT409`). Every accepted revision is retained in `gym_battle_report_history`.

Statuses:

- `in_progress`: tickets are already spent, and coordination views show the player attacking.
- `completed`: records actual spend and HP; `cleared: true` sets all HP to zero and releases unused commitments in that battle.
- `skipped`: zero tickets, no clear; the planned step is finished without spending.
- `void`: zero tickets, no clear; invalidates the result and reopens its original planned commitment unless another report clears that battle.

For a planned attempt, player, purpose, leader and circuit must match its assignment. Actual ticket cost, day, team, and result may differ. An unplanned report uses a new attempt UUID. Report IDs and battle locations cannot be repurposed by corrections. Unknown HP is null, never silently interpreted as zero.

## Bot implementation and deployment

The structured commands and authorization below are implemented in the separate `bot/` package. See its README for configuration previews, guild-only command registration, local hosting, and tests. The trusted worker calls `read_discord_battle_context`, `link_discord_battle_member`, `record_discord_battle_report`, and `read_discord_battle_receipt`; these are service-role-only routes, not browser endpoints. The bridge delegates to the existing report RPC under an explicitly configured admin profile and separately records the verified Discord actor and interaction.

1. Configure a guild/channel allowlist and explicit Discord-user-to-gym-roster mapping. Shared website login is not an identity mapping. Only officers may report for other players or correct their reports.
2. Use the trusted service-role server bridge, configured for one gym and a delegated admin reporting profile. Keep backend keys server-side. Shared member credentials cannot call it. Its database-side guild/channel/officer/player checks enforce the integration boundary.
3. Structured slash commands: `/gvg next`, `/gvg tickets`, `/gvg run` (leader by name; matches the player's planned attempt or records unplanned work; `skipped:true` records a skip), and `/gvg correct`. Free-form interpretation is a later feature.
4. Derive stable report UUIDs from the Discord interaction ID and retain the interaction/report association. Retries must reuse the UUID and exact payload, including notes. Fetch current revisions for corrections; surface conflicts instead of overwriting.
5. Acknowledge confirmed writes in the originating channel, including player, leader, circuit, ticket spend and HP. Do not acknowledge a successful save before the database accepts it.
6. Actor identity and originating interaction are now retained in `gym_discord_report_events` in the same transaction as the core revision history. A durable receipt permits safe redelivery even if later corrections changed the report. A note alone is never treated as a verified Discord identity.

Required before bot startup: authorized reporting channels, gym/reporting-profile configuration, hosting choice, and player identity links. The existing Windows User token was verified for application `rampardos`, installed in `MastersOfDiscord - Gym`, using read-only API requests. No messages, command registrations, or bot connections were made during implementation.

Application version conflicts use PostgREST's [custom HTTP error status](https://docs.postgrest.org/en/stable/references/errors.html#raise-errors-with-http-status-codes), rather than a retryable database serialization error.
