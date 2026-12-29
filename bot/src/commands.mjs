import { ApplicationCommandType, ContextMenuCommandBuilder, SlashCommandBuilder } from "discord.js";
import { DAY_CHOICES } from "../../shared/availability.mjs";
import { datamineCommand } from "./datamine.mjs";
import { compareCommand } from "./compare.mjs";
import { rotationCommand } from "./rotations.mjs";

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
          .setDescription("Your jobs: what to play, your builds, and reporting"),
      ),
    ),
  )
  .addSubcommand((s) =>
    day(
      player(
        s
          .setName("tickets")
          .setDescription("A player's tickets left"),
      ),
    ),
  )
  .addSubcommand((s) => {
    s.setName("correct")
      .setDescription(
        "Correct a report by its ID (easier: /gvg next)",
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
      .setDescription("Officer: link a Discord user to a roster player, or as a guest")
      .addUserOption((o) =>
        o.setName("user").setDescription("Who, if they are in this server"),
      )
      .addStringOption((o) =>
        o
          .setName("member")
          .setDescription("The roster player they are")
          .setAutocomplete(true),
      )
      .addBooleanOption((o) =>
        o
          .setName("guest")
          .setDescription("Not in the gym: can sign in and make their own builds, teams and rotations"),
      )
      .addStringOption((o) =>
        o
          .setName("user_id")
          .setDescription("Instead of user: the Discord user ID of someone who isn't in this server")
          .setMaxLength(24),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("unlink")
      .setDescription("Officer: remove a Discord link; a guest can't sign in any more")
      .addUserOption((o) =>
        o.setName("user").setDescription("Who, if they are in this server"),
      )
      .addStringOption((o) =>
        o
          .setName("user_id")
          .setDescription("Instead of user: their Discord user ID, or pick a guest")
          .setMaxLength(24)
          .setAutocomplete(true),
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
      .addStringOption((o) =>
        o
          .setName("leader")
          .setDescription("Only this gym leader's battles")
          .setAutocomplete(true),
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
        o
          .setName("ping_online")
          .setDescription("Officer: ping each player when their online window starts instead of now (needs post or channel)"),
      )
      .addBooleanOption((o) =>
        o
          .setName("leader_pings")
          .setDescription("Officer: post the plan; ping players in their leader channels with their part (updates access)"),
      )
      .addBooleanOption((o) =>
        o
          .setName("leader_channels")
          .setDescription("Officer: post each leader's part in its leader channel, no pings (add post:true for the full plan)"),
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
      .setDescription("Start here: which command does what"),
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
      )
      .addBooleanOption((o) =>
        o.setName("compare").setDescription("Also compare damage per ticket with earlier runs of this team on this leader"),
      )
      .addStringOption((o) =>
        o.setName("cheer").setDescription("Who cheered this run (read from a screenshot when there is one)").setAutocomplete(true),
      )
      .addBooleanOption((o) =>
        o.setName("setup_before").setDescription("Did a setup run before this one? (default: from this battle's reports)"),
      )
      .addStringOption((o) =>
        o.setName("rotation").setDescription("Optional: the rotation used (moves in order, or a saved rotation's name)").setMaxLength(500),
      );
    return day(player(s));
  });

// Availability: timezones, free windows, busy/tentative blocks (shared/availability.mjs).
const scheduleTarget = (s) =>
  s.addUserOption((o) => o.setName("player").setDescription("Officer: someone else's schedule (defaults to yours)"));
const scheduleEntry = (s, kind, description) => {
  s.setName(kind)
    .setDescription(description)
    .addStringOption((o) =>
      o.setName("date").setDescription("today, tomorrow, 12/4, Dec 4, 12/4-12/6, or 12/7+ for onward (your time)").setMaxLength(60),
    )
    .addStringOption((o) =>
      o.setName("days").setDescription("Repeat on these days (with date: only those days in the range)").addChoices(...DAY_CHOICES),
    )
    .addStringOption((o) =>
      o.setName("from").setDescription("Start: 7am, 13:30, a range like 9am-5pm, or a Discord timestamp <t:…>").setMaxLength(60),
    )
    .addStringOption((o) =>
      o.setName("to").setDescription("End: 11pm, a duration like 2h, or a Discord timestamp (default: 2h after start)").setMaxLength(60),
    )
    .addBooleanOption((o) => o.setName("all_day").setDescription("The whole day (leave from/to empty)"))
    .addStringOption((o) => o.setName("note").setDescription("Why, e.g. work, exam, convention").setMaxLength(300));
  if (kind !== "busy")
    s.addBooleanOption((o) =>
      o.setName("replace").setDescription(`Replace your usual (undated) ${kind} windows with this one`),
    );
  return scheduleTarget(s);
};
command
  .addSubcommand((s) =>
    s
      .setName("online")
      .setDescription("Who's available right now, maybe on, away, and coming on soon")
      .addIntegerOption((o) =>
        o.setName("hours").setDescription("Look ahead this many hours for who comes on next (default 6)").setMinValue(1).setMaxValue(48),
      ),
  )
  .addSubcommand((s) =>
    scheduleTarget(
      s
        .setName("timezone")
        .setDescription("Set your timezone and/or availability note (empty: show it)")
        .addStringOption((o) =>
          o.setName("zone").setDescription("Your city's zone, e.g. America/New_York (type to search; EST/AEST/UTC+8 work)").setAutocomplete(true).setMaxLength(60),
        )
        .addStringOption((o) =>
          o.setName("note").setDescription("e.g. happy to stay up late; \"-\" clears it").setMaxLength(500),
        ),
    ),
  )
  .addSubcommand((s) => scheduleEntry(s, "free", "Add when you CAN play: usual hours, or a day's only windows"))
  .addSubcommand((s) => scheduleEntry(s, "busy", "Add when you CAN'T play: work, sleep, a trip, an appointment"))
  .addSubcommand((s) => scheduleEntry(s, "tentative", "Add when you're online but only maybe available"))
  .addSubcommand((s) =>
    scheduleTarget(
      s
        .setName("schedule")
        .setDescription("View a schedule (timezone, status now, entries) or remove an entry")
        .addStringOption((o) =>
          o.setName("remove").setDescription("Entry to remove (type to pick)").setAutocomplete(true),
        ),
    ),
  )
  .addSubcommand((s) =>
    s
      .setName("purpose")
      .setDescription("What is my purpose?"),
  )
  .addSubcommand((s) =>
    s
      .setName("set_purpose")
      .setDescription("Officer: give players a purpose (an image and/or text) for /gvg purpose")
      .addStringOption((o) =>
        o
          .setName("members")
          .setDescription("Players, comma-separated (pab, sunyshore), or all")
          .setRequired(true)
          .setAutocomplete(true)
          .setMaxLength(1000),
      )
      .addAttachmentOption((o) =>
        o.setName("image").setDescription("Image the bot posts for them (PNG, JPEG or WebP, up to 10 MB)"),
      )
      .addStringOption((o) =>
        o.setName("text").setDescription("Text posted with it").setMaxLength(500),
      )
      .addBooleanOption((o) =>
        o.setName("clear").setDescription("Remove their purpose instead"),
      ),
  );

// Builds and the team library (bot/src/builds.mjs, bot/src/teams.mjs).
command
  .addSubcommand((s) =>
    s
      .setName("build")
      .setDescription("Your saved build of a sync pair: progress, grid, gear, lucky skill, notes")
      .addStringOption((o) =>
        o.setName("pair").setDescription("Sync pair (your roster first; type to search)").setRequired(true).setAutocomplete(true).setMaxLength(100),
      )
      .addStringOption((o) =>
        o.setName("member").setDescription("Officer: another player's builds").setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName("team")
      .setDescription("Browse the team library: slots, alternates, who can field it (officers can edit)")
      .addStringOption((o) => o.setName("team").setDescription("Saved team (type to search; empty lists them all)").setAutocomplete(true))
      .addIntegerOption((o) => o.setName("slot").setDescription("Officer: slot to change (1-3; one past the last adds a slot)").setMinValue(1).setMaxValue(3))
      .addStringOption((o) => o.setName("pair").setDescription("Officer: new pair for that slot").setAutocomplete(true).setMaxLength(100))
      .addStringOption((o) =>
        o.setName("alternates").setDescription('Officer: that slot\'s alternates, comma-separated ("-" clears them)').setAutocomplete(true).setMaxLength(100),
      ),
  );

// Gear sets (bot/src/gear.mjs): skill gear themes/effects/feathers use autocomplete (select menus hold 25 options).
const GEAR_TYPE_CHOICES = [{ name: "The team's attack type", value: "team" },
  ...["Normal", "Fire", "Water", "Electric", "Grass", "Ice", "Fighting", "Poison", "Ground", "Flying", "Psychic", "Bug", "Rock", "Ghost", "Dragon", "Dark", "Steel", "Fairy"]
    .map((t) => ({ name: t, value: t }))];
command.addSubcommand((s) =>
  s
    .setName("gear")
    .setDescription("Your gear sets (Bandana, Bracelet, Pin shared by a team) and which set each team uses")
    .addStringOption((o) => o.setName("set").setDescription("Gear set to open or change (type to search; empty lists them)").setAutocomplete(true).setMaxLength(100))
    .addStringOption((o) => o.setName("new").setDescription("Create a new gear set with this name").setMaxLength(60))
    .addStringOption((o) => o.setName("slot").setDescription("Piece to change").addChoices(
      { name: "Bandana (Sp. Atk)", value: "Bandana" }, { name: "Bracelet (Atk)", value: "Bracelet" }, { name: "Pin (HP)", value: "Pin" }))
    .addStringOption((o) => o.setName("kind").setDescription("Type gear (3★ Lv 15), skill gear, or empty").addChoices(
      { name: "Type gear", value: "type" }, { name: "Skill gear", value: "skill" }, { name: "Empty", value: "empty" }))
    .addStringOption((o) => o.setName("type").setDescription("Type gear: its type (default: the team's attack type)").addChoices(...GEAR_TYPE_CHOICES))
    .addStringOption((o) => o.setName("themes").setDescription("Skill gear: 1-3 themes, comma-separated (type to search)").setAutocomplete(true).setMaxLength(100))
    .addStringOption((o) => o.setName("stats").setDescription('Skill gear: stats, e.g. "Atk 80, HP 10" (multiples of 5; "-" clears)').setMaxLength(60))
    .addStringOption((o) => o.setName("effects").setDescription('Skill gear: up to 3 effects, comma-separated (type to search; "-" clears)').setAutocomplete(true).setMaxLength(100))
    .addStringOption((o) => o.setName("feather").setDescription("Skill gear: the feather it was rolled with (optional)").setAutocomplete(true).setMaxLength(100))
    .addStringOption((o) => o.setName("team").setDescription("Use this set for a saved team").setAutocomplete(true).setMaxLength(100))
    .addBooleanOption((o) => o.setName("default").setDescription("Make it your default set (used for teams without their own choice)"))
    .addStringOption((o) => o.setName("name").setDescription("Rename the set").setMaxLength(60))
    .addStringOption((o) => o.setName("member").setDescription("Officer: another player's gear").setAutocomplete(true)),
);

/** The same as /gvg status, under the name people try first. */
export const HELP_COMMAND = "help";
export const helpCommand = new SlashCommandBuilder().setName(HELP_COMMAND).setDescription("What Rampardos can do for you, with buttons for the most used").setDMPermission(false);

/** Right-click a message with a results screenshot → Apps → Report GVG run. */
export const RUN_MENU_NAME = "Report GVG run";
export const runMenu = new ContextMenuCommandBuilder()
  .setName(RUN_MENU_NAME)
  .setType(ApplicationCommandType.Message)
  .setDMPermission(false);

// Just for fun (bot/src/fun.mjs). Their own commands because /gvg is near Discord's limits (25 subcommands, 8000 characters).
command.addSubcommand((s) => s.setName("pineapple").setDescription("The conga rotation (video)"));
export const samuelCommand = new SlashCommandBuilder()
  .setName("samuel")
  .setDescription("Hear from Samuel (Samuel: add your own lines and images here)")
  .setDMPermission(false)
  .addStringOption((o) => o.setName("line").setDescription("Samuel: add a line").setMaxLength(1500))
  .addAttachmentOption((o) => o.setName("image").setDescription("Samuel: add an image or GIF (up to 10 MB), alone or with a line"))
  .addIntegerOption((o) => o.setName("remove").setDescription("Samuel or an officer: remove the entry with this number").setMinValue(1))
  .addBooleanOption((o) => o.setName("list").setDescription("Samuel or an officer: show every entry and its number (private)"));
export const summonCommand = new SlashCommandBuilder()
  .setName("summon")
  .setDescription("Draw a summoning circle: a temporary channel that pings a player until they arrive")
  .setDMPermission(false)
  .addUserOption((o) => o.setName("user").setDescription("Who to summon").setRequired(true))
  .addIntegerOption((o) => o.setName("times").setDescription("Most pings to send, one a minute (default 5)").setMinValue(1).setMaxValue(10))
  .addStringOption((o) => o.setName("reason").setDescription("Why they are needed").setMaxLength(200));
export const allCommands = [command, helpCommand, runMenu, samuelCommand, summonCommand, datamineCommand, compareCommand, rotationCommand];

/** A subcommand's options, or a command's own when it has no subcommands. */
const optionList = (data) => data[0]?.options ?? data.filter((o) => o.value !== undefined);

export function interactionOptions(interaction) {
  const result = {};
  for (const option of optionList(interaction.options.data))
    result[option.name === "attempt" ? "attemptId" : option.name] =
      option.attachment
        ? { url: option.attachment.url, contentType: option.attachment.contentType, size: option.attachment.size }
        : option.value;
  return result;
}
