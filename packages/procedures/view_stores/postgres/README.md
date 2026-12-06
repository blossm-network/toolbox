# PostgreSQL view store

Keeps a view store's rows in PostgreSQL. This package currently holds the storage and the reads: `store`, `find`, `count`, `stream` and `remove`. Writes, text search, declared indexes and the server that wires them to `@blossm/view-store` are added on top.

## Storage

One PostgreSQL schema per view store, with one table, `views`:

| Column | Holds                                                                   |
| ------ | ----------------------------------------------------------------------- |
| `id`   | The row's `headers.id`. Primary key.                                    |
| `doc`  | `{ body, headers, trace }` as JSON, as the MongoDB view store keeps it. |

`store({ database, namespace, schema })` creates them if they are missing, under a lock, so several instances can start at once. The login role needs `CREATE` on the database. A row whose document does not carry its own id, as text, is refused by the table.

`connect(connection)` opens the pool with a limit of 10 seconds on any one statement. A query that runs out of time is refused.

A date is kept as text in the form `Date.prototype.toISOString()` gives, and is read back as that text.

## Queries

A query is what `@blossm/view-query` accepts. Nothing else reaches this package. It answers as MongoDB does for:

- equality with text, numbers, booleans, null, objects and lists, including a value found in a list, and a field reached through a list of objects,
- `$ne $in $nin $all $gt $gte $lt $lte $exists $type $size $mod $regex $not $elemMatch $and $or $nor`.

A query is first cast against the view's schema by Mongoose's own query casting, on a model with no connection. This is the casting the MongoDB view store applies, so `"5"` finds the number 5, a schema's setters run, and a list compared with a field that holds one value means any of them. What that casting refuses for a field's type is refused here, as is a number that is not finite.

### Where it differs from MongoDB

- **Objects** are equal when they hold the same keys and values. The order of keys does not matter.
- **Null** matches a null at the path, or a row with nothing at the path at all. Where a list holds some objects with the field and some without, MongoDB matches null and this does not.
- **Ranges** (`$gt` and the others) compare text, numbers, dates and booleans, each with its own kind. Text is ordered by its bytes. A range against null, an object or a list is refused.
- **Patterns** are PostgreSQL regular expressions, not PCRE. The options `i`, `m` and `s` mean what they mean in MongoDB. A pattern that does not compile is refused.
- **`$type: "date"`** matches text shaped as the ISO form above, with the month, day and time in range. It does not check the calendar, and the same value also matches `"string"`.
- **`$elemMatch` with fields** looks only at members that are objects. MongoDB also reads a member that is a list as an object keyed by position.
- **A path segment made of digits** is a position in a list, never a key of an object.
- **Sorting** a field the schema declares as one number, text, date or boolean orders by that type, with absent and null first when ascending. Any other field is ordered as PostgreSQL orders JSON. Every sort ends with the id, and a read with no sort is ordered by id, so the order is total and the same every time while the rows do not change. Pages are cut by offset: a row added, removed or re-sorted between two requests can shift what the next page holds.
- **Removal** deletes one row at most, the first by id.

## Tests

`yarn test` runs without a database. `yarn test:integration` needs `TEST_POSTGRES_URL`, a disposable PostgreSQL 15 or later. It creates schemas named `bvt_...` and drops them. Its main test answers 1,500 generated queries and compares each answer with `mingo`, an independent implementation of MongoDB's matching.
