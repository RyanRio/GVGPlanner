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
  .addSubcommand((s) => {
    s.setName("correct")
      .setDescription(
        "Correct or void a saved report (ID and revision from its confirmation)",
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
          .setDescription("Officer: mention linked players with attempts (needs post or channel)"),
      )
      .addBooleanOption((o) =>
        o.setName("mine").setDescription("Only your own attempts (private)"),
      )
      .addStringOption((o) =>
        o
          .setName("channel")
          .setDescription("Officer: post in this channel under the gvg category, created if new (e.g. circuits-1-to-3)")
          .setMaxLength(90),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("channels")
      .setDescription("Officer: create/update the gvg category with a private channel per leader for its players")
      .addBooleanOption((o) => o.setName("apply").setDescription("Make the changes (default: preview only)"))
      .addStringOption((o) =>
        o.setName("category").setDescription("Category name (default from the challenge, e.g. gvg-5)").setMaxLength(90),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("status")
      .setDescription("Check the current challenge and your roster link"),
  )
  .addSubcommand((s) => {
    s.setName("run")
      .setDescription("Report your run: leader + HP % left (or cleared), or a results screenshot")
      .addStringOption((o) =>
        o.setName("leader").setDescription("Gym leader (your open runs are listed first)").setAutocomplete(true),
      )
      .addStringOption((o) =>
        o.setName("hp").setDescription("HP % left, center/left/right, e.g. 41/23/33").setMaxLength(40),
      )
      .addBooleanOption((o) => o.setName("cleared").setDescription("This run cleared all three units"))
      .addBooleanOption((o) =>
        o.setName("skipped").setDescription("A planned run you won't do: frees its tickets (no HP needed)"),
      )
      .addStringOption((o) =>
        o
          .setName("purpose")
          .setDescription("Setup or attack, if you have both planned here or it wasn't planned")
          .addChoices({ name: "Attack", value: "attack" }, { name: "Setup", value: "setup" }),
      )
      .addAttachmentOption((o) =>
        o.setName("screenshot").setDescription("Or: the results screen (Score Details + carried-over HP)"),
      )
      .addStringOption((o) =>
        o.setName("notes").setDescription("Handoff notes").setMaxLength(1000),
      )
      .addIntegerOption((o) =>
        o.setName("score").setDescription("Optional: score obtained (gives exact damage)").setMinValue(0),
      )
      .addIntegerOption((o) =>
        o.setName("tickets").setDescription("Only if different from your plan").setMinValue(1).setMaxValue(3),
      )
      .addIntegerOption((o) =>
        o.setName("circuit").setDescription("Only if not the leader's open circuit").setMinValue(1).setMaxValue(60),
      );
    return day(player(s));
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
