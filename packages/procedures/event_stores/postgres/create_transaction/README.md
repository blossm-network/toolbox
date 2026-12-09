A postgres event store server transaction function.

`isolation` is passed to the vendor's transaction; without it the vendor's
default, repeatable read, applies.
