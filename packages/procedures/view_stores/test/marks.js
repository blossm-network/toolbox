// What a view store does with a mutation's mark, whichever database keeps
// it. Each store's integration suite runs these against a real database,
// through the shared mapping (@blossm/view-store-mutations) and the store's
// own functions. The body has `title`, a string that is searched and that a
// store may let one row alone have, and `value`, a number.
//
// A mark is written `[number, generation]`: the number of the root's last
// event, and 0 for a play an event's notice started or a replay's
// generation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { remove, write } from "../../../lib/view_store_mutations/index.js";

const source = (root) => ({
  network: "some.network",
  service: "some-service",
  domain: "some-domain",
  root,
});

// `store` gives the functions a view store server is made with: `writeFn`,
// `removeFn`, `generationFn`, `findFn`, `countFn` and `streamFn`. `context`
// is what a mutation is sent with where the store has one. `rounds` is how
// many times each race is run.
export default ({ store, context, rounds = 50 }) => {
  const formatFn = ({ body }) => body;
  // What these tests write of a body: a store's schema may add to it.
  const ours = (body) =>
    body &&
    Object.fromEntries(
      ["title", "value"]
        .filter((key) => body[key] != undefined)
        .map((key) => [key, body[key]]),
    );
  const sent = ([number, generation], root, text) => ({
    ...source(root),
    // As a query string carries them, for a removal.
    number: text ? String(number) : number,
    generation: text ? String(generation) : generation,
  });
  const put = async (id, update, mark, { root = "a", query } = {}) =>
    ours(
      (
        await write({ writeFn: store().writeFn, formatFn })({
          id,
          body: {
            update,
            ...(query && { query }),
            ...(context && { context }),
            mark: sent(mark, root),
          },
        })
      )?.view.body,
    );
  const del = async (id, mark, { root = "a", query } = {}) =>
    (
      await remove({ removeFn: store().removeFn })({
        id,
        ...(query && { query }),
        ...(context && { context }),
        mark: sent(mark, root, true),
      })
    ).deletedCount;
  const read = async (id) => {
    const [row] = await store().findFn({ query: { "headers.id": id } });
    return ours(row?.body);
  };
  const shuffled = (list) =>
    list
      .map((value) => [Math.random(), value])
      .sort(([a], [b]) => a - b)
      .map(([, value]) => value);

  it("takes a later event over an earlier one", async () => {
    const id = randomUUID();
    assert.deepEqual(await put(id, { title: `first ${id}` }, [1, 0]), {
      title: `first ${id}`,
    });
    assert.deepEqual(await put(id, { title: `second ${id}` }, [2, 0]), {
      title: `second ${id}`,
    });
    assert.deepEqual(await read(id), { title: `second ${id}` });
  });

  it("answers an earlier event as a write that met no row, and changes nothing", async () => {
    const id = randomUUID();
    await put(id, { title: `second ${id}` }, [2, 0]);
    assert.equal(await put(id, { title: `first ${id}` }, [1, 0]), undefined);
    assert.deepEqual(await read(id), { title: `second ${id}` });
  });

  it("does not take the same mark again: a write after a write changes nothing", async () => {
    const id = randomUUID();
    await put(id, { title: `one way ${id}` }, [2, 0]);
    assert.equal(await put(id, { title: `another ${id}` }, [2, 0]), undefined);
    assert.deepEqual(await read(id), { title: `one way ${id}` });
    // Nor at a replay's generation.
    await put(id, { title: `replayed ${id}` }, [2, 5]);
    assert.equal(await put(id, { title: `again ${id}` }, [2, 5]), undefined);
    assert.deepEqual(await read(id), { title: `replayed ${id}` });
  });

  it("does not take the same mark again: a removal after a write removes nothing", async () => {
    const id = randomUUID();
    await put(id, { title: `kept ${id}` }, [2, 0]);
    assert.equal(await del(id, [2, 0]), 0);
    assert.deepEqual(await read(id), { title: `kept ${id}` });
  });

  it("does not take the same mark again: a write after a removal makes no row", async () => {
    const id = randomUUID();
    await put(id, { title: `first ${id}` }, [1, 0]);
    assert.equal(await del(id, [2, 0]), 1);
    assert.equal(await put(id, { title: `back ${id}` }, [2, 0]), undefined);
    assert.equal(await read(id), undefined);
  });

  it("takes event 0, and not again", async () => {
    const id = randomUUID();
    assert.deepEqual(await put(id, { title: `zero ${id}` }, [0, 0]), {
      title: `zero ${id}`,
    });
    assert.equal(await del(id, [0, 0]), 0);
    assert.equal(await del(id, [1, 0]), 1);
    assert.equal(await put(id, { title: `zero ${id}` }, [0, 0]), undefined);
    assert.equal(await read(id), undefined);
  });

  it("takes a later generation of the same event, for a write and for a removal", async () => {
    const id = randomUUID();
    await put(id, { title: `generation 3 ${id}` }, [4, 3]);
    assert.deepEqual(await put(id, { title: `generation 4 ${id}` }, [4, 4]), {
      title: `generation 4 ${id}`,
    });
    assert.equal(
      await put(id, { title: `generation 3 ${id}` }, [4, 3]),
      undefined,
    );
    assert.equal(await del(id, [4, 4]), 0);
    assert.equal(await del(id, [4, 3]), 0);
    assert.deepEqual(await read(id), { title: `generation 4 ${id}` });
    assert.equal(await del(id, [4, 5]), 1);
    assert.equal(await read(id), undefined);
    // And a removal by an earlier generation is outdone by a later write.
    assert.deepEqual(await put(id, { title: `generation 6 ${id}` }, [4, 6]), {
      title: `generation 6 ${id}`,
    });
  });

  it("keeps a replay's result when an old revision's write of the same event lands late", async () => {
    const id = randomUUID();
    // The old revision wrote the row when the event was played.
    await put(id, { title: `old ${id}` }, [4, 0]);
    // A replay by the new revision removes it, at the same event.
    assert.equal(await del(id, [4, 8]), 1);
    // A write the old revision queued at that event arrives afterwards.
    assert.equal(await put(id, { title: `old ${id}` }, [4, 0]), undefined);
    assert.equal(await read(id), undefined);

    // The same where the replay wrote and the late mutation removes.
    const other = randomUUID();
    await put(other, { title: `new ${other}` }, [4, 8]);
    assert.equal(await del(other, [4, 0]), 0);
    assert.deepEqual(await read(other), { title: `new ${other}` });
  });

  it("settles two replays of one event on the later generation, whichever lands first", async () => {
    for (const order of [
      [7, 8],
      [8, 7],
    ]) {
      const id = randomUUID();
      await put(id, { title: `live ${id}` }, [4, 0]);
      for (const generation of order)
        await put(id, { title: `replay ${generation} ${id}` }, [4, generation]);
      assert.deepEqual(await read(id), { title: `replay 8 ${id}` }, order);
    }
    // A write and a removal.
    for (const order of [
      [7, 8],
      [8, 7],
    ]) {
      const id = randomUUID();
      await put(id, { title: `live ${id}` }, [4, 0]);
      for (const generation of order)
        generation == 8
          ? await del(id, [4, 8])
          : await put(id, { title: `replay 7 ${id}` }, [4, 7]);
      assert.equal(await read(id), undefined, order);
    }
  });

  it("takes a later event over any replay of an earlier one, whichever lands last", async () => {
    const id = randomUUID();
    await put(id, { title: `replay ${id}` }, [4, 900]);
    assert.deepEqual(await put(id, { title: `live ${id}` }, [5, 0]), {
      title: `live ${id}`,
    });
    // The replay's task for the earlier event lands after it.
    assert.equal(await put(id, { title: `replay ${id}` }, [4, 901]), undefined);
    assert.equal(await del(id, [4, 902]), 0);
    assert.deepEqual(await read(id), { title: `live ${id}` });

    const other = randomUUID();
    await put(other, { title: `live ${other}` }, [5, 0]);
    assert.equal(
      await put(other, { title: `replay ${other}` }, [4, 900]),
      undefined,
    );
    assert.deepEqual(await read(other), { title: `live ${other}` });
  });

  it("keeps a removed row removed when an earlier write arrives after the removal", async () => {
    const id = randomUUID();
    await put(id, { title: `registered ${id}` }, [1, 0]);
    assert.equal(await del(id, [2, 0]), 1);
    assert.equal(await read(id), undefined);
    assert.equal(
      await put(id, { title: `registered ${id}` }, [1, 0]),
      undefined,
    );
    assert.equal(await read(id), undefined);
  });

  it("keeps a removal of a row that was never written", async () => {
    const id = randomUUID();
    // The removal is played before the write it follows has arrived.
    assert.equal(await del(id, [5, 0]), 0);
    assert.equal(await put(id, { title: `late ${id}` }, [4, 0]), undefined);
    assert.equal(await read(id), undefined);
  });

  it("makes the row again for a write later than its removal, as a new row", async () => {
    const id = randomUUID();
    await put(id, { title: `before ${id}`, value: 1 }, [1, 0]);
    await del(id, [2, 0]);
    assert.deepEqual(await put(id, { title: `after ${id}` }, [3, 0]), {
      title: `after ${id}`,
    });
    // Nothing of the row that was removed is in the one made after it.
    assert.deepEqual(await read(id), { title: `after ${id}` });
  });

  it("writes a row again, after its rows alone were lost, by a replay's generation", async () => {
    const id = randomUUID();
    await put(id, { title: `first ${id}` }, [3, 0]);
    // The row is gone and what was kept of it is not: no mark removes one.
    await store().lose(id);
    assert.equal(await read(id), undefined);
    assert.equal(await put(id, { title: `same ${id}` }, [3, 0]), undefined);
    assert.deepEqual(await put(id, { title: `replayed ${id}` }, [3, 1]), {
      title: `replayed ${id}`,
    });
  });

  it("does not take an earlier removal", async () => {
    const id = randomUUID();
    await put(id, { title: `kept ${id}` }, [5, 0]);
    assert.equal(await del(id, [4, 0]), 0);
    assert.deepEqual(await read(id), { title: `kept ${id}` });
  });

  it("orders each root by its own marks", async () => {
    const id = randomUUID();
    await put(id, { title: `from a ${id}` }, [5, 0], { root: "a" });
    // Another root's first mark is taken whatever a's is.
    assert.deepEqual(await put(id, { value: 1 }, [1, 0], { root: "b" }), {
      title: `from a ${id}`,
      value: 1,
    });
    assert.equal(await put(id, { value: 0 }, [0, 0], { root: "b" }), undefined);
    assert.equal(
      await put(id, { title: `old a ${id}` }, [4, 0], { root: "a" }),
      undefined,
    );
    assert.deepEqual(await read(id), { title: `from a ${id}`, value: 1 });
    // b removes the row. An earlier reading of a does not bring it back, and
    // a later one makes it.
    assert.equal(await del(id, [2, 0], { root: "b" }), 1);
    assert.equal(
      await put(id, { title: `old a ${id}` }, [4, 0], { root: "a" }),
      undefined,
    );
    assert.equal(await read(id), undefined);
    assert.deepEqual(
      await put(id, { title: `new a ${id}` }, [6, 0], { root: "a" }),
      { title: `new a ${id}` },
    );
  });

  it("does not advance the mark of a conditional write or removal whose query no row met", async () => {
    const id = randomUUID();
    await put(id, { title: `here ${id}` }, [1, 0]);
    assert.equal(
      await put(id, { value: 3 }, [3, 0], { query: { title: "elsewhere" } }),
      undefined,
    );
    // Mark stayed at [1, 0], so [2, 0] still applies.
    assert.deepEqual(await put(id, { title: `updated ${id}` }, [2, 0]), {
      title: `updated ${id}`,
    });
    assert.equal(await del(id, [4, 0], { query: { title: "elsewhere" } }), 0);
    // Mark stayed at [2, 0], so [3, 0] still applies.
    assert.deepEqual(await put(id, { title: `final ${id}` }, [3, 0]), {
      title: `final ${id}`,
    });
    assert.deepEqual(await read(id), { title: `final ${id}` });
  });

  it("keeps no mark of a write refused for what it holds", async () => {
    const id = randomUUID();
    await assert.rejects(put(id, { value: "not a number" }, [9, 0]));
    assert.deepEqual(await put(id, { title: `valid ${id}` }, [1, 0]), {
      title: `valid ${id}`,
    });
  });

  // The mark is taken first and the row written after: a title another row
  // has alone fails the write once the mark is the row's. With the write the
  // mark goes too, or the same mark sent again would be answered as older
  // and the write lost.
  it("keeps no mark of a write that fails after its mark was taken, for a row's first mark and for a later one", async () => {
    const other = randomUUID();
    const taken = `one alone ${other}`;
    await put(other, { title: taken }, [1, 0]);

    const first = randomUUID();
    await assert.rejects(put(first, { title: taken }, [9, 0]));
    assert.equal(await read(first), undefined);
    assert.deepEqual(await put(first, { title: `own ${first}` }, [9, 0]), {
      title: `own ${first}`,
    });

    const later = randomUUID();
    await put(later, { title: `here ${later}` }, [3, 0]);
    await assert.rejects(put(later, { title: taken }, [9, 0]));
    assert.deepEqual(await read(later), { title: `here ${later}` });
    assert.deepEqual(await put(later, { title: `own ${later}` }, [9, 0]), {
      title: `own ${later}`,
    });
  });

  it("shows no removed row to a read by id, a query, a count, a search or a stream of ids", async () => {
    const id = randomUUID();
    const word = `w${randomUUID().replaceAll("-", "")}`;
    const kept = randomUUID();
    // One number no other row has, and one word.
    const value = Math.floor(Math.random() * 1e12);
    await put(id, { title: `${word} removed`, value }, [1, 0]);
    await put(kept, { title: `${word} kept`, value }, [1, 0]);
    assert.equal(await del(id, [2, 0]), 1);
    await put(id, { title: `${word} removed`, value }, [1, 0]);

    const query = { "body.value": value };
    const ids = (rows) => rows.map((row) => row.headers.id);
    assert.deepEqual(await store().findFn({ query: { "headers.id": id } }), []);
    assert.deepEqual(ids(await store().findFn({ query })), [kept]);
    assert.equal(await store().countFn({ query }), 1);
    assert.deepEqual(ids(await store().findFn({ query: {}, text: word })), [
      kept,
    ]);
    assert.equal(await store().countFn({ query: {}, text: word }), 1);
    const streamed = [];
    await store().streamFn({
      query,
      fn: (row) => streamed.push(row.headers.id),
    });
    assert.deepEqual(streamed, [kept]);
  });

  it("gives each replay a whole generation above zero, higher each time, and never one twice when many ask at once", async () => {
    const first = await store().generationFn();
    assert.ok(Number.isSafeInteger(first) && first > 0, String(first));
    const second = await store().generationFn();
    assert.ok(second > first);
    const at = await Promise.all(
      Array.from({ length: 40 }, () => store().generationFn()),
    );
    assert.equal(new Set(at).size, 40);
    assert.ok(
      at.every((given) => Number.isSafeInteger(given) && given > second),
    );
    assert.ok((await store().generationFn()) > Math.max(...at));
  });

  it("settles a write and a later removal sent at once on no row, every time", async function () {
    this.timeout(120000);
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      await Promise.all(
        shuffled([
          () => put(id, { title: `registered ${id}` }, [1, 0]),
          () => put(id, { title: `registered ${id}` }, [1, 0]),
          () => put(id, { title: `older ${id}` }, [0, 0]),
          () => del(id, [2, 0]),
        ]).map((fn) => fn()),
      );
      assert.equal(await read(id), undefined, `round ${round}`);
      // And what arrives later still is older still.
      assert.equal(
        await put(id, { title: `registered ${id}` }, [1, 0]),
        undefined,
      );
      assert.equal(await read(id), undefined, `round ${round}`);
    }
  });

  it("settles writes sent at once on the greatest mark, every time", async function () {
    this.timeout(120000);
    const marks = [
      [0, 0],
      [1, 0],
      [1, 3],
      [2, 0],
      [2, 9],
      [3, 0],
      [3, 1],
      [3, 2],
    ];
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      const taken = await Promise.all(
        shuffled(marks.map((mark, value) => [mark, value])).map(
          ([mark, value]) => put(id, { value }, mark),
        ),
      );
      assert.deepEqual(await read(id), { value: 7 }, `round ${round}`);
      // The greatest is taken whenever it arrives.
      assert.ok(
        taken.some((body) => body?.value == 7),
        `round ${round}`,
      );
    }
  });

  it("takes one of many writes with the same mark sent at once, every time", async function () {
    this.timeout(120000);
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      const taken = await Promise.all(
        Array.from({ length: 6 }, (_, value) => put(id, { value }, [4, 2])),
      );
      const written = taken.filter(Boolean);
      assert.equal(written.length, 1, `round ${round}`);
      assert.deepEqual(await read(id), written[0], `round ${round}`);
    }
  });

  it("settles a replay's removal and the old revision's write of the same event, sent at once, on no row, every time", async function () {
    this.timeout(120000);
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      await put(id, { title: `old ${id}` }, [3, 0]);
      await Promise.all(
        shuffled([
          () => del(id, [4, 8]),
          () => put(id, { title: `old ${id}` }, [4, 0]),
          () => put(id, { title: `older replay ${id}` }, [4, 7]),
        ]).map((fn) => fn()),
      );
      assert.equal(await read(id), undefined, `round ${round}`);
    }
  });

  it("settles a removal and a later write sent at once on the row, every time", async function () {
    this.timeout(120000);
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      await put(id, { title: `first ${id}` }, [1, 0]);
      await Promise.all(
        shuffled([
          () => del(id, [2, 0]),
          () => put(id, { title: `again ${id}` }, [3, 0]),
          () => put(id, { title: `first ${id}` }, [1, 0]),
        ]).map((fn) => fn()),
      );
      assert.deepEqual(
        await read(id),
        { title: `again ${id}` },
        `round ${round}`,
      );
    }
  });
};
