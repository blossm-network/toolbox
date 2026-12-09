// What a view store does with marked mutations, whichever database keeps it.
// Each store's integration suite runs these against a real database, through
// the shared mapping (@blossm/view-store-mutations) and the store's own
// functions. The body has `title`, a string that is searched and that a
// store may let one row alone have, and `value`, a number.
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
// `removeFn`, `findFn`, `countFn` and `streamFn`. `context` is what a
// mutation is sent with where the store has one. `rounds` is how many times
// each race is run.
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
  const put = async (id, update, number, { root = "a", query } = {}) =>
    ours(
      (
        await write({ writeFn: store().writeFn, formatFn })({
          id,
          body: {
            update,
            ...(query && { query }),
            ...(context && { context }),
            ...(number != undefined && {
              mark: { ...source(root), number },
            }),
          },
        })
      )?.view.body,
    );
  const del = async (id, number, { root = "a", query } = {}) =>
    (
      await remove({ removeFn: store().removeFn })({
        id,
        ...(query && { query }),
        ...(context && { context }),
        ...(number != undefined && {
          // As a query string carries it.
          mark: { ...source(root), number: String(number) },
        }),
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

  it("takes a higher number over a lower one", async () => {
    const id = randomUUID();
    assert.deepEqual(await put(id, { title: `first ${id}` }, 1), {
      title: `first ${id}`,
    });
    assert.deepEqual(await put(id, { title: `second ${id}` }, 2), {
      title: `second ${id}`,
    });
    assert.deepEqual(await read(id), { title: `second ${id}` });
  });

  it("answers a lower number as a write that met no row, and changes nothing", async () => {
    const id = randomUUID();
    await put(id, { title: `second ${id}` }, 2);
    assert.equal(await put(id, { title: `first ${id}` }, 1), undefined);
    assert.deepEqual(await read(id), { title: `second ${id}` });
  });

  it("takes the same number again", async () => {
    const id = randomUUID();
    await put(id, { title: `one way ${id}` }, 2);
    assert.deepEqual(await put(id, { title: `another ${id}` }, 2), {
      title: `another ${id}`,
    });
    assert.deepEqual(await read(id), { title: `another ${id}` });
  });

  it("takes number 0, and nothing lower than it afterwards", async () => {
    const id = randomUUID();
    assert.deepEqual(await put(id, { title: `zero ${id}` }, 0), {
      title: `zero ${id}`,
    });
    assert.equal(await del(id, 1), 1);
    assert.equal(await put(id, { title: `zero again ${id}` }, 0), undefined);
    assert.equal(await read(id), undefined);
  });

  it("keeps a removed row removed when an older write arrives after the removal", async () => {
    const id = randomUUID();
    await put(id, { title: `registered ${id}` }, 1);
    assert.equal(await del(id, 2), 1);
    assert.equal(await read(id), undefined);
    assert.equal(await put(id, { title: `registered ${id}` }, 1), undefined);
    assert.equal(await read(id), undefined);
  });

  it("keeps a removal of a row that was never written", async () => {
    const id = randomUUID();
    // The removal is played before the write it follows has arrived.
    assert.equal(await del(id, 5), 0);
    assert.equal(await put(id, { title: `late ${id}` }, 4), undefined);
    assert.equal(await read(id), undefined);
  });

  it("makes the row again for a write newer than its removal, as a new row", async () => {
    const id = randomUUID();
    await put(id, { title: `before ${id}`, value: 1 }, 1);
    await del(id, 2);
    assert.deepEqual(await put(id, { title: `after ${id}` }, 3), {
      title: `after ${id}`,
    });
    // Nothing of the row that was removed is in the one made after it.
    assert.deepEqual(await read(id), { title: `after ${id}` });
  });

  it("does not take an older removal", async () => {
    const id = randomUUID();
    await put(id, { title: `kept ${id}` }, 5);
    assert.equal(await del(id, 4), 0);
    assert.deepEqual(await read(id), { title: `kept ${id}` });
  });

  it("orders each root by its own numbers", async () => {
    const id = randomUUID();
    await put(id, { title: `from a ${id}` }, 5, { root: "a" });
    // Another root's first number is taken whatever a's is.
    assert.deepEqual(await put(id, { value: 1 }, 1, { root: "b" }), {
      title: `from a ${id}`,
      value: 1,
    });
    assert.equal(await put(id, { value: 0 }, 0, { root: "b" }), undefined);
    assert.equal(
      await put(id, { title: `old a ${id}` }, 4, { root: "a" }),
      undefined,
    );
    assert.deepEqual(await read(id), { title: `from a ${id}`, value: 1 });
    // b removes the row. An older reading of a does not bring it back, and
    // a newer one makes it.
    assert.equal(await del(id, 2, { root: "b" }), 1);
    assert.equal(
      await put(id, { title: `old a ${id}` }, 4, { root: "a" }),
      undefined,
    );
    assert.equal(await read(id), undefined);
    assert.deepEqual(
      await put(id, { title: `new a ${id}` }, 6, { root: "a" }),
      {
        title: `new a ${id}`,
      },
    );
  });

  it("takes the mark of a write whose query no row met", async () => {
    const id = randomUUID();
    await put(id, { title: `here ${id}` }, 1);
    assert.equal(
      await put(id, { value: 3 }, 3, { query: { title: `elsewhere ${id}` } }),
      undefined,
    );
    assert.equal(await put(id, { title: `older ${id}` }, 2), undefined);
    assert.deepEqual(await read(id), { title: `here ${id}` });
  });

  it("keeps no mark of a write that was refused", async () => {
    const id = randomUUID();
    await assert.rejects(put(id, { value: "not a number" }, 9));
    assert.deepEqual(await put(id, { title: `valid ${id}` }, 1), {
      title: `valid ${id}`,
    });
  });

  it("puts a mutation without a mark in no order, and leaves the marks as they are", async () => {
    const id = randomUUID();
    await put(id, { title: `marked ${id}` }, 5);
    assert.deepEqual(await put(id, { title: `unmarked ${id}` }), {
      title: `unmarked ${id}`,
    });
    assert.equal(await put(id, { title: `older ${id}` }, 4), undefined);
    assert.deepEqual(await read(id), { title: `unmarked ${id}` });
  });

  it("shows no removed row to a read by id, a query, a count, a search or a stream of ids", async () => {
    const id = randomUUID();
    const word = `w${randomUUID().replaceAll("-", "")}`;
    const kept = randomUUID();
    // One number no other row has, and one word.
    const value = Math.floor(Math.random() * 1e12);
    await put(id, { title: `${word} removed`, value }, 1);
    await put(kept, { title: `${word} kept`, value }, 1);
    assert.equal(await del(id, 2), 1);
    await put(id, { title: `${word} removed`, value }, 1);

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

  it("settles a write and a newer removal sent at once on no row, every time", async function () {
    this.timeout(120000);
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      await Promise.all(
        shuffled([
          () => put(id, { title: `registered ${id}` }, 1),
          () => put(id, { title: `registered ${id}` }, 1),
          () => put(id, { title: `older ${id}` }, 0),
          () => del(id, 2),
        ]).map((fn) => fn()),
      );
      assert.equal(await read(id), undefined, `round ${round}`);
      // And what arrives later still is older still.
      assert.equal(await put(id, { title: `registered ${id}` }, 1), undefined);
      assert.equal(await read(id), undefined, `round ${round}`);
    }
  });

  it("settles writes sent at once on the highest number, every time", async function () {
    this.timeout(120000);
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      await Promise.all(
        shuffled([0, 1, 2, 3, 4, 5, 6, 7]).map((number) =>
          put(id, { value: number }, number),
        ),
      );
      assert.deepEqual(await read(id), { value: 7 }, `round ${round}`);
    }
  });

  it("settles a removal and a newer write sent at once on the row, every time", async function () {
    this.timeout(120000);
    for (let round = 0; round < rounds; round++) {
      const id = randomUUID();
      await put(id, { title: `first ${id}` }, 1);
      await Promise.all(
        shuffled([
          () => del(id, 2),
          () => put(id, { title: `again ${id}` }, 3),
          () => put(id, { title: `first ${id}` }, 1),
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
