export { roundParameter } from "../../shared/battle-rule.mjs";

export function parameterLabel(rule: string) {
  return rule.replace(/Zero physical damage/gi, "Special damage only (zero physical damage)")
    .replace(/Zero special damage/gi, "Physical damage only (zero special damage)");
}

export function parameterColorKey(rule: string) {
  return rule.split(";").map((part) => part.trim())
    .filter((part) => !/^zero damage when not super effective$/i.test(part))
    .join("; ") || "No rules";
}

export function parameterLegend(rules: string[]) {
  const palette = ["DDEBF7", "FCE4D6", "E4DFEC", "D9EAD3", "FFF2CC", "F4CCCC", "D0E0E3", "EAD1DC"];
  const unique = [...new Set(rules.map(parameterColorKey))];
  let index = 0;
  return unique.map((rule) => ({ rule, label: parameterLabel(rule), fill: rule === "No rules" ? "F2F2F2" : palette[index++ % palette.length] }));
}
