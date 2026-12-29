// What a member reads when something goes wrong. Messages written for them pass; those about the bot's own computer or the database say
// nothing they can act on, so they become one of the two below (the log keeps the original, and officers still see it).
const SLOW = /timeout|timed out|abort|took too long to respond/i;
const TECHNICAL = /bot host|checkout|npm|\bNode\b|migration|HTTP \d|fetch failed|ECONN|ENO[A-Z]{3}|permission denied|violates|does not exist|schema cache|JSON|undefined|null|is not a function|unavailable|Request failed|Invalid Form Body/;

export const NOT_WORKING = "This part of the bot isn't working right now. Please tell an officer, and try again later.";
export function memberMessage(error, { officer = false, fallback = "That didn't work. Please try again." } = {}) {
  const message = String(error?.message ?? "").trim();
  if (!message) return fallback;
  if (error.name === "TimeoutError" || error.name === "AbortError" || SLOW.test(message)) return "The planner took too long to answer. Please try again in a minute.";
  if (!TECHNICAL.test(message)) return message;
  return officer ? `${NOT_WORKING}\n-# For officers: ${message}` : NOT_WORKING;
}
