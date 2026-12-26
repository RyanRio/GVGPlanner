// The parameter of a battle: the part of its rule that differs between battles of the same circuit, such as "Zero physical damage".
// Until a Gym Battle's data is out nobody knows which battle gets which, so a rotation can name the one it is played with
// (EnemySetupState.parameter). The rest of the circuit's rule, such as only supereffective attacks doing damage, still counts.
export const PARAMETERS = [
  { rule: "Zero physical damage", label: "No physical damage" },
  { rule: "Zero special damage", label: "No special damage" },
  { rule: "Zero damage when unaffected", label: "Only affected enemies take damage" },
  { rule: "P-move power ↑ 5", label: "Enemies' moves hit harder" },
  { rule: "Ally move gauge max -2", label: "2 fewer move gauge slots" },
] as const;
/** In the notice of Gym Battle No. 6, whose data isn't out yet. */
const ANNOUNCED: readonly string[] = ["Zero physical damage", "Zero damage when unaffected", "P-move power ↑ 5"];
/** Chosen to have none of them. */
export const NO_PARAMETER = "none";

const key = (text: string) => text.replace(/\s+/g, "").toLowerCase();
const clausesOf = (rule: string | null | undefined) => (rule ?? "").split(";").map((c) => c.trim()).filter((c) => c && !/^no rules?$/i.test(c));
const known = (clause: string) => PARAMETERS.find((p) => key(p.rule) === key(clause));

/** The battle's own parameters, null when its data names none. */
export const parameterOf = (rule: string | null | undefined): string | null => clausesOf(rule).map((c) => known(c)?.rule).find(Boolean) ?? null;
export const parameterName = (parameter: string) => (parameter === NO_PARAMETER ? "No parameter" : known(parameter)?.label ?? parameter);
/** A stored choice; undefined when there is none, or none this version knows. */
export const readParameter = (raw: unknown): string | undefined => (raw === NO_PARAMETER ? NO_PARAMETER : typeof raw === "string" ? known(raw)?.rule : undefined);

/** The rule with the chosen parameter in place of the battle's own; without a choice, the rule as it is. */
export function ruleWith(rule: string | null | undefined, parameter: string | undefined): string | null {
  if (!parameter) return rule ?? null;
  return [...(parameter === NO_PARAMETER ? [] : [parameter]), ...clausesOf(rule).filter((c) => !known(c))].join("; ") || null;
}

/** What can be chosen in this Gym Battle: the parameters its data has, or those announced while there is none. */
export function parameterChoices(battles: readonly { rule: string | null }[]): string[] {
  const own = new Set(battles.map((b) => parameterOf(b.rule)));
  const listed = PARAMETERS.map((p) => p.rule as string).filter((r) => own.has(r));
  return listed.length ? listed : [...ANNOUNCED];
}
