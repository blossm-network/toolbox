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
