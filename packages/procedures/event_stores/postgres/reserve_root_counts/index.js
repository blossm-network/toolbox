import deps from "./deps.js";

const isSyntheticRoot = (root) =>
  typeof root == "string" &&
  (root.startsWith("_step:") || root.startsWith("_wait:"));

export default ({ countsStore: { database, table } }) =>
  async ({ root, amount, transaction }) => {
    const pendingBlock = !isSyntheticRoot(root);
    const {
      rows: [count],
    } = await deps.db.query({
      database,
      text: `INSERT INTO ${table} AS counts (root, value, updated, pending_block)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (root) DO UPDATE
      SET value = counts.value + EXCLUDED.value,
          updated = EXCLUDED.updated,
          pending_block = EXCLUDED.pending_block
      RETURNING root, value, updated`,
      values: [root, amount, deps.dateString(), pendingBlock],
      transaction,
    });

    return { ...count, value: Number(count.value) };
  };
