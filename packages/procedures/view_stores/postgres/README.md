# PostgreSQL view store

Keeps a view store's rows in PostgreSQL. This package currently holds the storage and the reads: `store`, `find`, `count`, `stream` and `remove`. Writes, text search, declared indexes and the server that wires them to `@blossm/view-store` are added on top.

## Storage

One PostgreSQL schema per view store, with one table, `views`:

| Column | Holds                                                                   |
| ------ | ----------------------------------------------------------------------- |
| `id`   | The row's `headers.id`. Primary key.                                    |
| `doc`  | `{ body, headers, trace }` as JSON, as the MongoDB view store keeps it. |

`store({ database, namespace, schema })` creates them if they are missing, under a lock, so several instances can start at once. The login role needs `CREATE` on the database. A row whose document does not carry its own id, as text, is refused by the table.

`connect(connection)` opens the pool with a limit of 10 seconds on any one statement, unless the connection sets `statement_timeout` itself. The limit is on each statement. A stream reads 100 rows a statement, so it is limited a batch at a time, not as a whole: a stream serves internal callers, and a long replay is a legitimate one. A statement that runs out of time fails as a server error, since it may have been waiting on a lock, not on the asker's query.

A date is kept as text in the form `Date.prototype.toISOString()` gives, and is read back as that text. Dates are the years 0000 to 9999; one outside them is refused, in a query or a write, because its text would not sort as the date does.

A view's schema declares text, numbers, booleans, dates, objects, lists and mixed fields. A type that needs more than JSON to keep (a big integer, bytes, an object id, a map) is refused when the store is made.

## Queries

A query is what `@blossm/view-query` accepts. Nothing else reaches this package. It answers as MongoDB does for:

- equality with text, numbers, booleans, null, objects and lists, including a value found in a list, and a field reached through a list of objects,
- `$ne $in $nin $all $gt $gte $lt $lte $exists $type $size $mod $regex $not $elemMatch $and $or $nor`.

A query is first cast against the view's schema by Mongoose's own query casting, on a model with no connection. This is the casting the MongoDB view store applies, so `"5"` finds the number 5, a schema's setters run, and a list compared with a field that holds one value means any of them. What that casting refuses for a field's type is refused here, as is a number that is not finite. Of what goes wrong inside Mongoose or PostgreSQL, only that, and a pattern PostgreSQL cannot compile, is put down to the asker with a 400. What this package refuses itself, listed below, is a 400 too.

### Where it differs from MongoDB

- **Objects** are equal when they hold the same keys and values. The order of keys does not matter.
- **Null** matches a null at the path, or a row with nothing at the path at all. Where a list holds some objects with the field and some without, MongoDB matches null and this does not.
- **Ranges** (`$gt` and the others) compare text, numbers and booleans, each with its own kind. Text is ordered by its bytes. A range against null, an object or a list is refused.
- **Dates are text.** A date is compared, ranged and sorted as its ISO text, which orders as the date does. A row cannot tell a date from other text that happens to have a date's form, so on a field with no declared type a date and such text compare as equal kinds, where MongoDB keeps them apart.
- **Patterns** are PostgreSQL regular expressions, not PCRE. The options `i`, `m` and `s` mean what they mean in MongoDB. A pattern that does not compile is refused.
- **`$type: "date"`** matches text in the form above: four-digit year, with month, day and time in range. It does not check the calendar, and the same value also matches `"string"`.
- **`$elemMatch` with fields** looks only at members that are objects. MongoDB also reads a member that is a list as an object keyed by position.
- **A path segment made of digits** in a query is a position in the list the field before it holds, never a key of an object. It follows a field's name: a position first in a path, or straight after another position, is refused.
- **Sorting** a field the schema declares as one number, text, date or boolean orders by that type, with absent and null first when ascending. Any other field is ordered as PostgreSQL orders JSON. A sort by a list the schema declares, through one, or by a position is refused: MongoDB picks the least or greatest member, and this does not. A sort does not step through a list: where a field with no declared type holds a list on the way to the sort's path, that row has nothing there and sorts as absent. Every sort ends with the id, and a read with no sort is ordered by id, so the order is total and the same every time while the rows do not change. Pages are cut by offset: a row added, removed or re-sorted between two requests can shift what the next page holds.
- **Removal** deletes one row at most, the first by id.

## Tests

`yarn test` runs without a database. `yarn test:integration` needs `TEST_POSTGRES_URL`, a disposable PostgreSQL 15 or later. It creates schemas named `bvt_...` and drops them. Its main test answers 1,500 generated queries and compares each answer with `mingo`, an independent implementation of MongoDB's matching.
