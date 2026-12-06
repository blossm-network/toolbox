# PostgreSQL view store

Keeps a view store's rows in PostgreSQL. This package currently holds the storage, the reads, the writes and text search: `store`, `find`, `count`, `stream`, `remove` and `write`. Unique indexes and the server that wires them to `@blossm/view-store` are added on top.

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

## Writes

`write({ store, query, data, arrayFilters })` changes one row, named by `headers.id` in the query, and returns the row after the change. Where no row meets the query it makes one, unless the query has a condition on the body or the update uses a positional operator: then it returns null and writes nothing. That rule is `plan` in `@blossm/view-store-mutations`, shared with the MongoDB view store.

- **Casting and validation** are Mongoose's, on a model with no connection, with the options the MongoDB view store writes with. A value is cast to its field's type, a field the schema does not declare is dropped, what is set is validated, and a new row takes the schema's defaults. An update that does not fit is refused.
- **Every update operator** MongoDB applies to a document is applied to the row: `$set $unset $inc $mul $min $max $rename $currentDate $bit $push $addToSet $pull $pullAll $pop`, with `$each`, `$sort`, `$slice` and `$position`.
- **Inside lists:** a position (`items.0.n`), every member (`items.$[].n`), the members an array filter picks (`items.$[e].n`), and the positional operator (`items.$.n`), which stands for the first member that meets every condition the query puts on that list.
- **Concurrency:** the row's id is locked for the length of the write, whether or not the row exists yet, and the row is read after the lock is held. Two writes to one row happen one after the other, and neither is lost.

The operators are applied by this package, to plain paths: the positional operator, `$[]` and `$[name]` are each resolved to positions first, and each place is checked for what its operator needs. A change a place cannot hold is refused, as MongoDB refuses it.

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
- Of an index's options, `weights` is taken, and `name` is accepted and not used: an index here is named for what it is on. Any other option is refused when the store is made, as is a weight for a field the index does not make text. An index that is not a text index makes nothing: reads here are not answered from one.

## Tests

`yarn test` runs without a database. `yarn test:integration` needs `TEST_POSTGRES_URL`, a disposable PostgreSQL 15 or later. It creates schemas named `bvt_...`, `bvw_...` and `bvs_...` and drops them. The write suite includes 40 writers changing one row at once. Its main test answers 1,500 generated queries and compares each answer with `mingo`, an independent implementation of MongoDB's matching.
