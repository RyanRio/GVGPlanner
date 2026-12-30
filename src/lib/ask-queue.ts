// Shares questions out over workers. What somebody waits for goes before what is only expected to be of use, and a worker keeps to its own
// groups (leaders) while they have questions, because it remembers what it worked out for them (attackOn in clear-table.ts). Pure.

/** What questions are for. It can change while they wait. */
export interface Job { /** Somebody waits for it. */ wanted: boolean; /** Lower ones first, among those nobody waits for. */ rank: number; /** Not needed any more: its questions are never answered, unless somebody already works on them. */ dropped: boolean }
interface Item<Q, A> { question: Q; key: string | null; group: unknown; jobs: Job[]; answer: Promise<A>; done: (a: A) => void; failed: (e: unknown) => void }
export interface AskQueue<Q, A> {
  /** With a `key`, the same question is only asked once. Without a `job` somebody waits for it. */
  ask(question: Q, how?: { key?: string; job?: Job }): Promise<A>;
}

export function askQueue<Q, A>(workers: readonly ((question: Q) => Promise<A>)[], groupOf: (question: Q) => unknown): AskQueue<Q, A> {
  const known = new Map<string, Item<Q, A>>(), idle = new Set(workers.keys()), owner = new Map<unknown, number>();
  let waiting: Item<Q, A>[] = [];
  const wanted = (i: Item<Q, A>) => i.jobs.some((j) => j.wanted && !j.dropped), rank = (i: Item<Q, A>) => Math.min(...i.jobs.filter((j) => !j.dropped).map((j) => j.rank));
  const go = () => {
    if (!idle.size || !waiting.length) return;
    waiting = waiting.filter((i) => {
      const alive = i.jobs.some((j) => !j.dropped);
      if (!alive && i.key !== null) known.delete(i.key);
      return alive;
    });
    const first = waiting.filter(wanted), order = [...first, ...waiting.filter((i) => !wanted(i)).map((i) => ({ i, rank: rank(i) })).sort((a, b) => a.rank - b.rank).map(({ i }) => i)];
    // Whoever has the group of the first question goes first.
    const its = order[0] && owner.get(order[0].group);
    for (const w of [...idle].sort((a, b) => Number(b === its) - Number(a === its))) {
      const from = first.length ? first : order;
      // Another worker's group from the far end, since its own one starts at the front.
      const item = from.find((i) => owner.get(i.group) === w) ?? from.find((i) => !owner.has(i.group)) ?? from.at(-1);
      if (!item) return;
      for (const list of [waiting, first, order]) if (list.includes(item)) list.splice(list.indexOf(item), 1);
      idle.delete(w);
      if (!owner.has(item.group)) owner.set(item.group, w);
      workers[w]!(item.question).then(item.done, item.failed).finally(() => { idle.add(w); go(); });
    }
  };
  return {
    ask(question, { key, job = { wanted: true, rank: 0, dropped: false } } = {}) {
      const is = key === undefined ? undefined : known.get(key);
      if (is) { is.jobs.push(job); return is.answer; }
      let done!: Item<Q, A>["done"], failed!: Item<Q, A>["failed"];
      const answer = new Promise<A>((yes, no) => { done = yes; failed = no; }), item = { question, key: key ?? null, group: groupOf(question), jobs: [job], answer, done, failed };
      // One that nobody waits for may fail unheard.
      answer.catch(() => {});
      if (key !== undefined) known.set(key, item);
      waiting.push(item);
      go();
      return answer;
    },
  };
}
