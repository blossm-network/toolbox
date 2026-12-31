# PostgreSQL view store

Keeps a view store's rows in PostgreSQL. Its default export is a view store server, taking what `@blossm/mongodb-view-store` takes, with `connection` and `namespace` in place of that store's own settings:

```js
import viewStore from "@blossm/postgres-view-store";

await viewStore({
  schema,
  indexes,
  sorts,
  connection: { host, database, user, password, max },
  namespace,
  groupsLookupFn,
  // ...and the view's own functions: queryFn, sortFn, updateFn, formatFn, ...
});
```

It works out the store's indexes from the view's `indexes` and `sorts` as the MongoDB view store does (`viewIndexes` in `@blossm/format-mongodb-schema`), makes the store, and serves it through `@blossm/view-store`. The pieces are exported too: `connect`, `store`, `find`, `count`, `stream`, `remove` and `write`.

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
- A limit of zero finds no rows, where MongoDB takes zero for no limit. The view store's routes refuse zero, so this is only for a direct call to `find`.

## Writes

`write({ store, query, data, arrayFilters, mark })` changes one row, named by `headers.id` in the query, and returns the row after the change. Where no row meets the query it makes one, unless the query has a condition on the body or the update uses a positional operator: then it returns null and writes nothing. That rule is `plan` in `@blossm/view-store-mutations`, shared with the MongoDB view store.

- **Casting and validation** are Mongoose's, on a model with no connection, with the options the MongoDB view store writes with. A value is cast to its field's type, a field the schema does not declare is dropped, what is set is validated, and a new row takes the schema's defaults. An update that does not fit is refused.
- **Every update operator** MongoDB applies to a document is applied to the row: `$set $unset $inc $mul $min $max $rename $currentDate $bit $push $addToSet $pull $pullAll $pop`, with `$each`, `$sort`, `$slice` and `$position`.
- **Inside lists:** a position (`items.0.n`), every member (`items.$[].n`), the members an array filter picks (`items.$[e].n`), and the positional operator (`items.$.n`), which stands for the first member that meets every condition the query puts on that list.
- **Concurrency:** the row's id is locked for the length of the write, whether or not the row exists yet, and the row is read after the lock is held. Two writes to one row happen one after the other, and neither is lost.

The operators are applied by this package, to plain paths: the positional operator, `$[]` and `$[name]` are each resolved to positions first, and each place is checked for what its operator needs. A change a place cannot hold is refused, as MongoDB refuses it.

### Marks

`write` and `remove` take a `mark`, `{ key, number, generation }`, as `@blossm/view-store-mutations` hands it. Every mutation has one: there is no unmarked path. The rule, what a projection has to hold to, and how to operate on what is kept are in that package's README.

- **Kept in `view_marks`,** a table beside `views` with one row for each id and a JSON object of the greatest mark taken from each key, `{ key: [number, generation] }`. It is not part of a row's document, and a removal leaves it, so nothing a read does has to pass over removed rows. Nothing removes a row from `view_marks`.
- **Taken in one statement:** `INSERT ... ON CONFLICT (id) DO UPDATE ... WHERE` no mark is kept for the key, or `(kept number, kept generation) < (number, generation)`, `RETURNING id`. PostgreSQL compares the pair left to right, so the number decides before the generation, and an equal pair is not less. No row back means the mutation is not later, and nothing else is done.
- **In the transaction of the mutation.** The statement runs before the row is read, and holds its row in `view_marks` until the transaction ends. Mutations of one id are therefore one after another, and a mutation that fails takes its mark back with it. A removal runs in a READ COMMITTED transaction for this, and names its row by id.
- **`generation({ store })`** gives a replay its generation: `nextval` of the sequence `replay_generation`, made beside `views` and `view_marks` in the store's one serialized initializer. A sequence never gives a number twice and is not rolled back, so replays started at once get different generations.
- **Resetting:** dropping the view's schema drops rows, marks and the sequence together. Dropping `views` alone is repaired by a replay. After event streams are reset to lower numbers, drop the schema, with everything that writes to it stopped and drained.

### Where writes differ from MongoDB

- The positional operator needs one member that meets all the query's conditions on the list, written at the top of the query. MongoDB takes the first member matched by one of them.
- Members of a list are matched (for the positional operator, an array filter, and the conditions of `$pull`) by a matcher in the process, not by PostgreSQL. A date is text to it, so `$type: "date"` finds no member, a pattern is a JavaScript regular expression, and objects are equal whatever the order of their keys.
- An array filter is conditions on one name, written as fields (`{ "e.n": { $gte: 1 }, "e.id": "a" }`). `$and`, `$or` and `$nor` at the top of an array filter are refused.
- Two paths that turn out to name the same place in a row, or one inside the other, are refused, however they were written.
- A date is text, so `$min`, `$max` and `$sort` order a date among text. Text is ordered by its UTF-16 code units.
- A row is kept as `jsonb`, which keeps no order for an object's fields. Objects are compared (by `$min`, `$max`, `$sort` on whole members, `$addToSet` and `$pullAll`) with their fields in the order of their names, so `{ a: 1, b: 2 }` and `{ b: 2, a: 1 }` are one value. MongoDB compares fields in the order they were written.
- A position in a list is written without leading zeros, and at most 1,024 past the end of the list. The positions between are filled with nulls, as in MongoDB.
- The positional operator is refused after `$ne`, `$not` or `$nin` on the list, as in MongoDB.
- `$bit` works on whole numbers of 32 bits. Anything else, in the row or the update, is refused.
- `$currentDate` sets a date. The MongoDB timestamp form is refused.
- A write that would leave a number that is not finite is refused.
- A field named as something every JavaScript object has (`constructor`, `toString`, `__proto__` and the like) cannot be written.

## Search

`find`, `count` and `stream` take `text` beside the query, and `store` takes the view's `indexes`, as MongoDB index specifications. The fields a view declares as text are the ones searched:

```js
indexes: [
  [
    { "body.name": "text", "body.about": "text" },
    { weights: { "body.name": 10 } },
  ],
];
```

A row is found when:

- **its words** hold any of the words searched for, in any form (`run` finds `running` and `runs`, by English stems). `"A phrase in quotes"` must be there word for word, and each one given must be; where there is a phrase, the other words only add to the rank, as in MongoDB. A `-word` or `-"phrase"` must not be there.
- **a text field** holds the whole of the text searched for as part of its text, whatever the case. This is how part of a word is found. A field whose name ends in `.id` is left out of this: an id is found by its whole words, not by part of one.
- **its id** is the text searched for.

Text that is a UUID is searched for as one phrase, and not in part.

Rows come best match first: the row whose id was searched for, then by rank, then in the order asked for. Rank is each field's `ts_rank` for the words, times the field's weight (1 unless declared), added up. A search of a view with no text field is refused.

`store` keeps one index of each row's words, and, where the `pg_trgm` extension is installed in the database, one for each text field matched in part. Only an administrator of the database can install it (`CREATE EXTENSION pg_trgm`); without it a search in part still works and reads every row the query leaves. The result says which: `store(...).trigram`. Indexes of an earlier declaration are dropped.

### Where search differs from MongoDB

- The rank is PostgreSQL's, not MongoDB's `textScore`. The order of rows that match about as well can differ.
- Words are split and stemmed by PostgreSQL's `english` configuration. Its stop words and stems are close to MongoDB's, not the same.
- A phrase is matched whatever the case, anywhere in a field's text, and across the lines of a list of text.
- A text field holds text or a list of text, as in MongoDB. Where one holds an object or a list of lists, the text inside is found by word only, not by part of a word or by phrase.
- Of a text index's options, `weights` is taken, and `name` is accepted and not used: an index here is named for what it is on. A weight for a field the index does not make text is refused when the store is made.

## Unique indexes

An index declared `unique` lets one row at most have a value, or the values of several fields together:

```js
indexes: [
  [{ "body.email": 1 }, { unique: true }],
  [
    { "body.team": 1, "body.seat": 1 },
    { unique: true, sparse: true },
  ],
  [
    { "body.handle": 1 },
    { unique: true, partialFilterExpression: { "body.status": "open" } },
  ],
];
```

- Nothing at a path counts as a null there, as in MongoDB: two rows without the field are two rows with the same value.
- `sparse` leaves out the rows with nothing at any of the index's paths.
- `partialFilterExpression` is a query, read as any query to this store is, and the index holds only for the rows it finds. It can't be on `headers.id`, and can't be given with `sparse`.

A write that would give a second row the value is refused with a 409, and nothing of it is kept. Where rows already break an index, the index can't be made and `store` fails with PostgreSQL's error.

## Filters and sorts

`store` takes `filters` and `sorts` beside `indexes`, each a list of `{ path: 1 or -1 }`. The view store server gives it groups and the fields of each declared index that are not text as filters, and each declared sort, within the context where the view has one (`viewIndexes`).

- A filter keeps one index of what each row holds at its fields: every value there and, where one is a list, each member. A read that asks for a value at one of those fields (a bare value, `$eq`, `$in`, `$all`, or `$elemMatch` with `$eq` or `$in`, as the groups a reader is in are asked for) looks only at the rows that hold it. The index chooses the rows to look at, and the query itself still decides each one.
- A condition that null meets, a negation (`$ne`, `$nin`, `$not`, `$nor`), and a range, `$exists`, `$type`, `$size`, `$mod`, `$regex` or any other `$elemMatch` reads without the index.
- A sort keeps one index in its order. A read in exactly that order, or exactly the other way round, takes its rows from it; any other sort, and a sort PostgreSQL judges cheaper to do itself, is sorted when read. A sort by a list is refused when the store is made.
- An index a view no longer declares is dropped when the store next starts.
- A filter's or a sort's key is a path with no position in it, and 1 or -1. MongoDB's other kinds of key (`hashed`, `2d`, `2dsphere`) are refused when the store is made, and `$**` is read as a field of that name, not as every field. A sort of no fields is refused where the view has no context, and with one adds an index of the context alone.
- Indexes are made and dropped as the store starts, in its one transaction. Making one reads every row and holds off writes until the store has started; dropping one holds off reads too. Each statement has the connection's `statement_timeout`, so a large view's first index may need a longer one for that start.

### Where indexes differ from MongoDB

- A unique index is on one value a row. A field the schema declares as a list, or reached through one, is refused when the store is made: MongoDB would keep each member unique.
- A value is found by the path's names alone, not by stepping through a list on the way. Where a field holds a list or an object anyway, the whole of it is the value, and an object's fields are compared in no order.
- Numbers are compared as numbers, text exactly, with no collation.
- `partialFilterExpression` takes every operator a query does, which is more than MongoDB allows there.
- A `partialFilterExpression` is taken to be a query `@blossm/view-query` accepts, and is not checked against that grammar here: a malformed one may hold for every row. One with the name `headers.id` as a key anywhere in it, inside a value included, is refused. A pattern in one is compiled by PostgreSQL when a row first meets it, so a pattern that isn't valid fails `store` over existing rows, or the first write it reads.
- The statements this store makes take a backslash in text as itself, which is PostgreSQL's default (`standard_conforming_strings` on). The database keeps that setting.
- Any option but `unique`, `sparse`, `partialFilterExpression`, `name` and `weights` is refused when the store is made. Every declared index that is not text is also a filter, below.

## Tests

`npm test` runs without a database. `npm run test:integration` needs `TEST_POSTGRES_URL`, a disposable PostgreSQL 15 or later. It creates schemas named `bvt_...`, `bvw_...`, `bvs_...`, `bvu_...`, `bvv_...` and `bvm_...` and drops them. The marks suite is the one both stores run (`../test/marks.js`), with 200 rounds of each race of mutations sent at once. The other suites send each mutation as the first mark of a source of its own, which a row always takes. The write suite includes 40 writers changing one row at once. Its main test answers 1,500 generated queries and compares each answer with `mingo`, an independent implementation of MongoDB's matching.
