import { ApplicationCommandType, ContextMenuCommandBuilder, SlashCommandBuilder } from "discord.js";

const player = (sub) =>
  sub.addUserOption((o) =>
    o
      .setName("player")
      .setDescription("Player (defaults to your linked roster)"),
  );
const day = (sub) =>
  sub.addIntegerOption((o) =>
    o
      .setName("day")
      .setDescription("Event day, required if no reset timestamp is configured")
      .setMinValue(1)
      .setMaxValue(7),
  );
function reportOptions(sub, { start = false } = {}) {
  sub.addStringOption((o) =>
    o
      .setName("attempt")
      .setDescription("Exact planned attempt ID from /gvg next")
      .setAutocomplete(true),
  );
  player(sub);
  day(sub);
  sub.addIntegerOption((o) =>
    o
      .setName("tickets")
      .setDescription("Actual cost; defaults to the planned cost")
      .setMinValue(1)
      .setMaxValue(3),
  );
  sub.addBooleanOption((o) =>
    o
      .setName("unplanned")
      .setDescription("Record unexpected work outside the saved rotation"),
  );
  sub.addIntegerOption((o) =>
    o
      .setName("leader")
      .setDescription("Leader slot 1–8 for unplanned work")
      .setMinValue(1)
      .setMaxValue(8),
  );
  sub.addIntegerOption((o) =>
    o
      .setName("circuit")
      .setDescription("Circuit for unplanned work")
      .setMinValue(1)
      .setMaxValue(60),
  );
  sub.addStringOption((o) =>
    o
      .setName("purpose")
      .setDescription("Purpose of unplanned work")
      .addChoices(
        { name: "Setup", value: "setup" },
        { name: "Attack", value: "attack" },
      ),
  );
  if (!start)
    sub.addStringOption((o) =>
      o
        .setName("status")
        .setDescription("Result, defaults to completed")
        .addChoices(
          { name: "Completed", value: "completed" },
          { name: "Skipped (zero tickets)", value: "skipped" },
        ),
    );
  if (!start)
    sub.addBooleanOption((o) =>
      o
        .setName("cleared")
        .setDescription("This attempt cleared all three enemy units"),
    );
  for (const position of ["center", "left", "right"])
    sub.addIntegerOption((o) =>
      o
        .setName(position)
        .setDescription(`${position} HP remaining; omit when unknown`)
        .setMinValue(0)
        .setMaxValue(Number.MAX_SAFE_INTEGER),
    );
  sub.addStringOption((o) =>
    o
      .setName("notes")
      .setDescription("Result/handoff notes")
      .setMaxLength(1000),
  );
  return sub;
}
export const command = new SlashCommandBuilder()
  .setName("gvg")
  .setDescription("Gym battle assignments, tickets, and reports")
  .setDMPermission(false)
  .addSubcommand((s) =>
    s
      .setName("ping")
      .setDescription("Bonk a player with a public reminder")
      .addUserOption((o) =>
        o.setName("user").setDescription("Player to ping").setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    day(
      player(
        s
          .setName("next")
          .setDescription("View upcoming assignments and current attacks"),
      ),
    ),
  )
  .addSubcommand((s) =>
    day(
      player(
        s
          .setName("tickets")
          .setDescription("View a player’s actual and committed ticket budget"),
      ),
    ),
  )
  .addSubcommand((s) =>
    reportOptions(
      s
        .setName("start")
        .setDescription("Mark an attempt in progress and spend its tickets"),
      { start: true },
    ),
  )
  .addSubcommand((s) =>
    reportOptions(
      s
        .setName("report")
        .setDescription("Report actual tickets, remaining HP, or a clear"),
    ),
  )
  .addSubcommand((s) => {
    s.setName("correct")
      .setDescription(
        "Correct or void a report with explicit revision checking",
      )
      .addStringOption((o) =>
        o
          .setName("report")
          .setDescription("Report UUID from its confirmation")
          .setRequired(true),
      )
      .addIntegerOption((o) =>
        o
          .setName("revision")
          .setDescription("Revision you reviewed")
          .setRequired(true)
          .setMinValue(1),
      );
    s.addStringOption((o) =>
      o
        .setName("status")
        .setDescription("New status")
        .addChoices(
          ...["in_progress", "completed", "skipped", "void"].map((value) => ({
            name: value.replaceAll("_", " "),
            value,
          })),
        ),
    );
    s.addIntegerOption((o) =>
      o
        .setName("tickets")
        .setDescription("Actual cost for in-progress/completed work")
        .setMinValue(1)
        .setMaxValue(3),
    );
    day(s);
    s.addBooleanOption((o) =>
      o
        .setName("cleared")
        .setDescription("Whether this report clears the leader"),
    );
    for (const position of ["center", "left", "right"])
      s.addIntegerOption((o) =>
        o
          .setName(position)
          .setDescription(`${position} HP; omit to preserve current value`)
          .setMinValue(0)
          .setMaxValue(Number.MAX_SAFE_INTEGER),
      );
    return s.addStringOption((o) =>
      o
        .setName("notes")
        .setDescription("Correction reason / replacement notes")
        .setMaxLength(1000),
    );
  })
  .addSubcommand((s) =>
    s
      .setName("link")
      .setDescription("Officer: link a Discord user to an imported roster")
      .addUserOption((o) =>
        o
          .setName("user")
          .setDescription("Discord gym member")
          .setRequired(true),
      )
      .addStringOption((o) =>
        o
          .setName("member")
          .setDescription("Roster player")
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("unlink")
      .setDescription("Officer: remove a Discord-to-roster link")
      .addUserOption((o) =>
        o
          .setName("user")
          .setDescription("Discord gym member")
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    day(
      s
        .setName("plan")
        .setDescription("The rotation for a day and/or circuits; officers can post it and ping assignees"),
    )
      .addIntegerOption((o) =>
        o
          .setName("from")
          .setDescription("First circuit to include, e.g. 1 (with to:3 for C1–C3)")
          .setMinValue(1)
          .setMaxValue(60),
      )
      .addIntegerOption((o) =>
        o
          .setName("to")
          .setDescription("Last circuit to include; without day, every day is shown")
          .setMinValue(1)
          .setMaxValue(60),
      )
      .addBooleanOption((o) =>
        o
          .setName("post")
          .setDescription("Officer: post the plan publicly in this channel"),
      )
      .addBooleanOption((o) =>
        o
          .setName("ping")
          .setDescription("Officer: mention linked players with attempts (needs post)"),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("status")
      .setDescription("Check the current challenge and your roster link"),
  )
  .addSubcommand((s) => {
    s.setName("run")
      .setDescription("Report a run from its results screenshot, or quickly by HP %")
      .addAttachmentOption((o) =>
        o.setName("screenshot").setDescription("Results screen (Score Details + carried-over HP)"),
      )
      .addStringOption((o) =>
        o.setName("hp").setDescription("HP % left, center/left/right, e.g. 41/23/33").setMaxLength(40),
      )
      .addIntegerOption((o) =>
        o.setName("score").setDescription("Score obtained (gives exact damage)").setMinValue(0),
      )
      .addIntegerOption((o) =>
        o.setName("leader").setDescription("Leader slot 1–8 if it can't be read").setMinValue(1).setMaxValue(8),
      )
      .addIntegerOption((o) =>
        o.setName("circuit").setDescription("Circuit if it can't be read").setMinValue(1).setMaxValue(60),
      )
      .addIntegerOption((o) =>
        o.setName("tickets").setDescription("Tickets used if it can't be read").setMinValue(1).setMaxValue(3),
      )
      .addBooleanOption((o) => o.setName("cleared").setDescription("This run cleared all three units"));
    player(s);
    return s.addStringOption((o) =>
      o.setName("notes").setDescription("Handoff notes").setMaxLength(1000),
    );
  });

/** Right-click a message with a results screenshot → Apps → Report GVG run. */
export const RUN_MENU_NAME = "Report GVG run";
export const runMenu = new ContextMenuCommandBuilder()
  .setName(RUN_MENU_NAME)
  .setType(ApplicationCommandType.Message)
  .setDMPermission(false);
export const allCommands = [command, runMenu];

export function interactionOptions(interaction) {
  const result = {};
  for (const option of interaction.options.data[0]?.options ?? [])
    result[option.name === "attempt" ? "attemptId" : option.name] =
      option.attachment
        ? { url: option.attachment.url, contentType: option.attachment.contentType, size: option.attachment.size }
        : option.value;
  return result;
}
