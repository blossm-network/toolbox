A view store server.

Ordinary ID-only writes can create a view. Writes with body query conditions or
positional update paths require an existing matching view and never upsert.
An unmatched conditional write returns no view, allowing the HTTP handler to
respond with 204. Array filters select elements independently of document queries.

Index keys and text weight keys are relative to the view body. MongoDB index
options are preserved. Field paths inside other native options, such as
partialFilterExpression or wildcardProjection, refer to the stored document and
therefore include body. where appropriate. MongoDB enforces these constraints
once the configured indexes initialize.

An explicit single-field ascending index takes precedence over an automatically
generated partial-word search helper on the same field. Its configured constraints
and options are retained.

Partial-word text matching treats punctuation literally, not as regular-expression
syntax. The full-text branch retains MongoDB text-search syntax. Search still
depends on the configured indexes and database execution limits; escaping a
pattern does not make an unanchored partial-word search constant-cost.

Text search is tested live on MongoDB 8.0 and 8.3. A read with `text` needs a
declared text index, and MongoDB's own rules for one apply, none of them checked
here: one text index per view; no keys after the text keys in a compound text
index (the store appends `headers.id` as a text key, and text keys must be
adjacent); keys before the text keys must be matched by equality in every text
read; a partial or hidden text index, or a partial or hidden explicit index on a
searched field, serves only reads that imply its filter. A declaration that
breaks the first two fails at startup; the others fail at the read.

## Marks

Every write and removal carries a mark (see `@blossm/view-store-mutations` for the rule, what a projection has to hold to, and how to operate on what is kept). There is no unmarked path.

- **Kept in `view_marks`,** a collection beside `views`: one document for each row's id, `{ _id, marks: { key: { number, generation } } }`. It is not part of the row, and a removal leaves it, so reads never see or pass over removed rows and a view's unique indexes are not touched. Nothing removes a document from `view_marks`.
- **Made at start.** The store creates `view_marks` explicitly, with majority write concern, before any route is served, and keeps its connection only once that has succeeded. "Already exists" is the one answer it passes over. A transaction that spans shards cannot create a collection, so a mutation's first statement must never have to.
- **Taken in one statement:** an `updateOne` whose filter is the id and "no mark for this key, or a lesser number, or the same number and a lesser generation", with `upsert`. Where the kept mark is the same or greater the filter finds nothing, the upsert tries to make a second document with the same `_id`, and MongoDB refuses it (11000): that refusal, on this statement alone, is the answer for a mutation that is not later. What is kept is read once more before saying so, and the mutation is tried again where it would in fact be taken (two first mutations of one id can collide the same way). Only a kept mark says a mutation is not later: where it is refused five times over with none, the store fails with a server error and the sender sends it again.
- **In one transaction with the mutation.** Both are kept or neither. Mutations of one row wait for each other, and a write the view refuses (a cast, a unique index) keeps no mark and is refused as before.
- **Needs transactions,** so a replica set or a sharded cluster. Every mutation fails on a standalone server.
- **A replay's generation** is counted in one document of `view_marks`, `{ _id: { replay: "generation" }, generation }`, whose `_id` no row's id can be. One `findOneAndUpdate` with `$inc` and majority write concern adds to it and answers the new count, outside any mutation's transaction, so replays started at once get different generations.
- **Resetting:** dropping `views` alone is repaired by a replay. After event streams are reset to lower numbers, drop `views` and `view_marks`, with everything that writes to them stopped and drained. Dropping `view_marks` also starts the count of replays again, which is safe only because the marks went with it.

The integration suite (`BLOSSM_TEST_MONGODB_URI`, a replica set) runs the marks tests both stores share, `../test/marks.js`, with 40 rounds of each race of mutations sent at once, and starts the store on a database whose `view_marks` was dropped. Sharded clusters are not tested here.
