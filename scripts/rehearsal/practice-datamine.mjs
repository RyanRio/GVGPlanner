// A practice datamine file for a Gym Battle that is only announced: No. 5's file with other leaders, HP, rules and dates, so the import and
// everything after it can be tried before the real file exists. What it says about the battle is made up. Pure: no I/O.

export const PRACTICE_PATH = '2.77/🥊 Pasio Gym Battle No. 6 (Details).txt';
/** In the game's order, which isn't the notice's. Name, type and weakness are made up. */
export const PRACTICE_LEADERS = [
  ['Falkner', 'Flying', 'Rock'], ['Bugsy', 'Bug', 'Flying'], ['Whitney', 'Normal', 'Fighting'], ['Tate & Liza', 'Ground', 'Grass'],
  ['Chuck', 'Fighting', 'Fairy'], ['Jasmine', 'Fairy', 'Poison'], ['Pryce', 'Ice', 'Steel'], ['Clair', 'Dragon', 'Ice'],
];
// No. 5's rules, and what the notice of No. 6 has instead.
const THEMES = [
  [/Zero special damage/g, 'Zero physical damage'], [/Ally move gauge max -2/g, 'P-move power ↑ 5'],
  [/Normal or supereffective only; ally supereffective power ↑5/g, 'zero damage when not super effective'],
  [/Opponents take zero damage from special attacks\./g, 'Opponents take zero damage from physical attacks.'],
  [/Reduces allies’ move gauge maximum by two\./g, 'Increases the damage opponents deal with moves by 50%.'],
  [/Opponents only take damage from Normal-type attacks or supereffective attacks\./g, 'Opponents take zero damage from attacks that are not supereffective.'],
  [/^.*Increases the damage allies deal with supereffective attacks by 50%\.\r?\n/gm, ''],
];
const DATES = { Announce: ['1/2/2027', '3/2/2027'], Battle: ['3/2/2027', '10/2/2027'], Ranking: ['10/2/2027', '14/2/2027'], Reward: ['14/2/2027', '21/2/2027'] };

/** `no5` = the text of No. 5's file in the datamine. */
export function practiceDatamine(no5) {
  let text = no5.replaceAll('Pasio Gym Battle No. 5', 'Pasio Gym Battle No. 6');
  for (const [phase, [start, end]] of Object.entries(DATES)) text = text.replace(new RegExp(`( ${phase}:\\r?\\n\\s+Start: )\\S+(.*\\r?\\n\\s+End: )\\S+`), `$1${start}$2${end}`);
  for (const [from, to] of THEMES) text = text.replace(from, to);
  let leader = -1, late = false;
  return text.split('\n').map((line) => {
    const tier = line.match(/^ {2}📋 (Circuit|Extra Battle) (\d+)/);
    // No. 5's HP is a quarter more than No. 4's from the fourth Extra Battle on.
    if (tier) { leader = -1; late = tier[1] === 'Extra Battle' && Number(tier[2]) >= 4; }
    if (/^ {4}🆔 /.test(line)) {
      const [name, type] = PRACTICE_LEADERS[++leader];
      return line.replace(/🆔 .+? \| 🏷️ .+? \| Challenge .+? \(/, `🆔 ${name} | 🏷️ ${type} | Challenge ${name} (`);
    }
    return line.replace(/Weakness: \w+ \| HP: ([\d,]+)/, (_, hp) => `Weakness: ${PRACTICE_LEADERS[leader][2]} | HP: ${Math.round(Number(hp.replaceAll(',', '')) / (late ? 1.25 : 1)).toLocaleString('en-US')}`);
  }).join('\n');
}
