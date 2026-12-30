import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PRACTICE_LEADERS, PRACTICE_PATH, practiceDatamine } from '../rehearsal/practice-datamine.mjs';
import { alignLeadersToSlots, latestGymBattlePath, parseGvgDatamine } from './gvg-datamine.mjs';

const repo = fileURLToPath(new URL('../../vendor/pokemas-datamine', import.meta.url));
const source = { path: '2.73/🥊 Pasio Gym Battle No. 4.txt' };
const text = execFileSync('git', ['-C', repo, 'show', `HEAD:${source.path}`], { encoding: 'utf8' });

test('No. 4 maps Sinnoh leaders, stats, effects, and full metadata', () => {
  const result = parseGvgDatamine(text, source);
  assert.deepEqual(result.leaders.map((l) => l.weakness_type), ['Grass', 'Flying', 'Fairy', 'Dragon', 'Dark', 'Fighting', 'Poison', 'Ground']);
  assert.equal(result.leaders[0].battle_2_effect, 'Enfeeble 2');
  assert.equal(result.leaders[6].battle_3_effect, 'Entry: Team Evasiveness ↑ 1');
  assert.equal(result.rounds[0].middle_hp, 500500);
  assert.equal(result.rounds[1].side_offenses, 960);
  assert.equal(result.rounds[14].middle_hp, 64088640);
  assert.equal(result.rounds[29].middle_hp, 64088640);
  assert.equal(result.rounds[29].cumulative_points, 79720000);
  assert.deepEqual(result.tickets.map((t) => [t.seconds, t.syncBuff]), [[90, 0], [180, 2], [270, 5]]);
  assert.equal(result.schedule.find((s) => s.phase === 'Battle').start, '3/10/2026 06:00:00');
  assert.equal(result.tiers[14].leaders[0].rules.length, 3);
  assert.equal(result.tiers[0].leaders[5].units[1].passives.length, 0);
  assert.equal(result.rawText, text);
  assert.match(result.source.sha256, /^[a-f0-9]{64}$/);
});

test('keeps the enemy damage reduction level, per unit (No. 4) or once per battle above the units (No. 5)', () => {
  const levels = (t) => new Set(parseGvgDatamine(t, source).tiers.flatMap((tier) => tier.leaders.flatMap((l) => l.units.map((u) => u.damageReduction))));
  assert.deepEqual([...levels(text)], ['All Enemy - Level 4']);
  const perBattle = text.replace(/^.*Passive Damage Reduction \(Enemy\): .+\r?\n/gm, '')
    .replace(/^(.*\[Center\] Weakness: )/gm, '       ♦️ Passive Damage Reduction (Enemy): All Enemies - Level 4 (GvG)\n$1');
  assert.deepEqual([...levels(perBattle)], ['All Enemies - Level 4 (GvG)']);
});

test('fails closed on incomplete or unrepresentable source', () => {
  assert.throws(() => parseGvgDatamine(text.slice(0, 10000), source));
  assert.throws(() => parseGvgDatamine(text.replace('HP: 500,500', 'HP: 500,501'), source), /leader-specific stats/);
  assert.throws(() => parseGvgDatamine(text.replace('Passive 2: Enfeeble 2', 'Missing passive'), source), /Missing battle effects/);
  assert.throws(() => parseGvgDatamine(text.replace('🆔 Gardenia', '🆔 Changed'), source), /identity/);
  assert.throws(() => parseGvgDatamine(text.replace('🎟️ Ticket x3', 'Ticket three'), source), /ticket/);
});

const no5 = { path: '2.75/🥊 Pasio Gym Battle No. 5 (Details).txt' };
let no5Text = null;
try { no5Text = execFileSync('git', ['-C', repo, 'show', `HEAD:${no5.path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* not synced yet */ }

test('No. 5 maps Kanto leaders onto the preparation draft weakness order', { skip: !no5Text && 'run npm run datamine:sync -- --latest first' }, () => {
  const result = parseGvgDatamine(no5Text, no5);
  assert.equal(result.name, 'Pasio Gym Battle No. 5');
  // Must match scripts/prepare-no5-assignments.ts slot order for adopt_gvg_datamine.
  assert.deepEqual(result.leaders.map((l) => l.weakness_type), ['Fighting', 'Electric', 'Ground', 'Fire', 'Psychic', 'Ghost', 'Rock', 'Bug']);
  assert.deepEqual(result.leaders.map((l) => l.leader_name), ['Brock', 'Misty', 'Lt. Surge', 'Erika', 'Koga', 'Sabrina', 'Blaine', 'Blue']);
  // Cross-checked against another gym's independently transcribed No. 5 sheet.
  assert.equal(result.rounds[0].middle_hp, 500500);
  assert.equal(result.rounds[0].side_hp, 250250);
  assert.equal(result.rounds[3].middle_hp, 7983360);
  assert.equal(result.rounds[14].middle_hp, 80110800);
  assert.equal(result.rounds[29].middle_hp, 80110800);
  assert.equal(result.schedule.find((s) => s.phase === 'Battle').start, '3/12/2026 06:00:00');
});

test('picks the newest Gym Battle file', () => {
  assert.equal(latestGymBattlePath(['2.71/🥊 Pasio Gym Battle No. 3.txt', '2.100/🥊 Pasio Gym Battle No. 7', no5.path, '2.76/👤 Trainer.txt']), '2.100/🥊 Pasio Gym Battle No. 7');
  assert.throws(() => latestGymBattlePath(['2.76/👤 Trainer.txt']), /No Gym Battle file/);
});

test('leaders move to the slots of an existing draft, with their own rules', () => {
  const original = parseGvgDatamine(text, source);
  const slots = original.leaders.map((l) => l.weakness_type).sort().map((weakness_type, i) => ({ slot_number: i + 1, weakness_type }));
  const aligned = alignLeadersToSlots(original, slots);
  assert.deepEqual(aligned.leaders.map((l) => [l.slot_number, l.weakness_type]), slots.map((s) => [s.slot_number, s.weakness_type]));
  for (const [i, tier] of aligned.tiers.entries()) for (const [j, leader] of tier.leaders.entries()) {
    assert.equal(leader.slot_number, j + 1);
    const { slot_number: _a, ...now } = leader;
    const { slot_number: _b, ...before } = original.tiers[i].leaders.find((l) => l.leader_name === leader.leader_name);
    assert.deepEqual(now, before);
  }
  assert.throws(() => alignLeadersToSlots(original, slots.map((s, i) => (i ? s : { ...s, weakness_type: 'Normal' }))), /weakness mismatch/);
});

test('the practice file for No. 6 reads like a real one: No. 4\'s HP, no physical damage, supereffective only from circuit 7', { skip: !no5Text && 'run npm run datamine:sync -- --latest first' }, () => {
  const result = parseGvgDatamine(practiceDatamine(no5Text), { path: PRACTICE_PATH }), no4 = parseGvgDatamine(text, source);
  assert.equal(result.name, 'Pasio Gym Battle No. 6');
  assert.deepEqual(result.rounds, no4.rounds);
  assert.deepEqual(result.leaders.map((l) => [l.leader_name, l.boss_type, l.weakness_type]), PRACTICE_LEADERS);
  const rules = (circuit) => result.tiers[circuit - 1].leaders.map((l) => l.rules.map((r) => r.text).join('; '));
  assert.ok(rules(1).concat(rules(3)).every((r) => /^(No rules)?$/i.test(r)));
  assert.ok(rules(4).some((r) => /Zero physical damage/.test(r)) && rules(6).every((r) => !/super ?effective/.test(r)));
  assert.ok(rules(7).every((r) => /zero damage when not super effective/.test(r)));
  assert.ok(!/special attacks|Normal-type|by 50%\.\s*$/m.test(JSON.stringify(rules(7))));
  assert.match(result.notes, /first appear at Extra Battle 4/);
  // The draft made from the notice keeps its slots.
  const slots = ['Grass', 'Ice', 'Fighting', 'Poison', 'Flying', 'Rock', 'Steel', 'Fairy'].map((weakness_type, i) => ({ slot_number: i + 1, weakness_type }));
  assert.deepEqual(alignLeadersToSlots(result, slots).leaders.map((l) => l.weakness_type), slots.map((s) => s.weakness_type));
});

test('the note names the first circuit with supereffective-only rules, also in No. 5\'s wording', { skip: !no5Text && 'run npm run datamine:sync -- --latest first' }, () => {
  assert.match(parseGvgDatamine(no5Text, no5).notes, /Super-effective-only restrictions first appear at/);
});
