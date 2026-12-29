// How the planner's questions are shared out over its workers (src/lib/ask-queue.ts).
//   npm.cmd run test:rotations
import assert from "node:assert/strict";
import test from "node:test";
import { askQueue, type Job } from "../../src/lib/ask-queue";

const tick = () => new Promise((r) => setTimeout(r));
/** Workers that answer when told to. `asked` = [worker, question] in the order they started. */
function setup(workers: number) {
  const asked: [number, string][] = [], open: { question: string; done: (a: string) => void; failed: (e: Error) => void }[] = [];
  const queue = askQueue<string, string>(Array.from({ length: workers }, (_, w) => (question) => new Promise((done, failed) => { asked.push([w, question]); open.push({ question, done, failed }); })), (q) => q[0]);
  const answer = async (question: string) => { const at = open.findIndex((o) => o.question === question); open.splice(at, 1)[0]!.done(`${question}!`); await tick(); };
  const names = () => asked.map(([, q]) => q);
  return { queue, asked, open, answer, names };
}

test("what is waited for goes before guesses, and what isn't needed any more is never started", async () => {
  const { queue, answer, names } = setup(1), guess = (rank: number): Job => ({ wanted: false, rank, dropped: false }), [late, soon, wrong] = [guess(3), guess(1), guess(2)];
  void queue.ask("a1", { job: guess(0) });
  void queue.ask("c1", { job: late! });
  void queue.ask("b1", { job: soon! });
  void queue.ask("d1", { job: wrong! });
  const wanted = queue.ask("b2");
  wrong!.dropped = true;
  await answer("a1");
  assert.deepEqual(names(), ["a1", "b2"]);
  // Somebody waits for it now.
  late!.wanted = true;
  await answer("b2");
  assert.equal(await wanted, "b2!");
  await answer("c1");
  await answer("b1");
  assert.deepEqual(names(), ["a1", "b2", "c1", "b1"]);
});

test("the same question is asked once, also when it was a guess first", async () => {
  const { queue, answer, names } = setup(1), guess: Job = { wanted: false, rank: 0, dropped: false };
  for (const q of ["a1", "a2", "a3"]) void queue.ask(q, { key: q, job: guess });
  const both = Promise.all([queue.ask("a3", { key: "a3" }), queue.ask("a3", { key: "a3" })]);
  // The guess is over, but somebody still waits for one of its questions. The other one can be asked again.
  guess.dropped = true;
  await answer("a1");
  await answer("a3");
  assert.deepEqual(await both, ["a3!", "a3!"]);
  assert.equal(await queue.ask("a1", { key: "a1" }), "a1!");
  const again = queue.ask("a2", { key: "a2" });
  await answer("a2");
  assert.equal(await again, "a2!");
  assert.deepEqual(names(), ["a1", "a3", "a2"]);
});

test("a worker keeps to its leader, and helps out when its own has nothing left", async () => {
  const { queue, asked, answer } = setup(2);
  for (const q of ["a1", "b1", "a2", "b2", "b3", "b4"]) void queue.ask(q);
  assert.deepEqual(asked, [[0, "a1"], [1, "b1"]]);
  await answer("b1");
  await answer("a1");
  await answer("a2");
  assert.deepEqual(asked.slice(2), [[1, "b2"], [0, "a2"], [0, "b4"]]);
});

test("an answer that fails reaches who waits for it, and the worker goes on", async () => {
  const { queue, open, answer } = setup(1), bad = queue.ask("a1"), good = queue.ask("a2");
  const heard = assert.rejects(bad, /broken/);
  open.shift()!.failed(new Error("broken"));
  await heard;
  await tick();
  await answer("a2");
  assert.equal(await good, "a2!");
});
