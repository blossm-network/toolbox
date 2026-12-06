# View query

What a view store accepts as a query, a sort and a search, checked the same
way whichever database holds the views. A query can come from a client, so
an adapter is only ever handed this grammar, within these sizes. Anything
else is refused with a 400 before the database is asked.

```js
import * as viewQuery from "@blossm/view-query";

const query = viewQuery.query({ name: "some-name", n: { $gt: 1 } });
const sort = viewQuery.sort({ name: "1" }); // { name: 1 }
const text = viewQuery.text("some search");
viewQuery.under("body", query); // { "body.name": ..., "body.n": ... }
```

## Queries

A query is an object of conditions on fields, named by dotted path.

| Kind | Operators |
| --- | --- |
| Compare | `$eq` `$ne` `$gt` `$gte` `$lt` `$lte` |
| Among | `$in` `$nin` `$all` |
| Combine | `$and` `$or` `$nor` at the top or nested, `$not` on a field |
| Shape | `$exists` `$type` `$size` `$elemMatch` |
| Pattern | `$regex` with `$options` of `i`, `m`, `s`; `$mod` |

Not supported, and refused: `$where`, `$expr`, `$jsonSchema`, `$text` (a
search is passed as `text`), geospatial and bitwise operators, and a regular
expression object in place of `$regex`.

Text with a NUL in it, or with half of a surrogate pair on its own, is refused
in a query, a sort and a search: no store can hold and compare it. The check
is exported as `sound`, for what a store adds or casts after this.

A field name cannot be empty, start with `$`, or be `__proto__`,
`constructor` or `prototype`.

`$exists`, `$size` and `$mod` read their argument from its text form, since a
query sent in an address arrives as text. A value compared with a field is
left as it is: the adapter casts it to the field's type.

## Sizes

See `limits` in `index.js`: the query's size as JSON, its depth, its number
of conditions, the members of one list, the length of a field path, a
pattern and a search, the fields in a sort, and how many rows a stream hands
on at once.
