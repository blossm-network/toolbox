Looks up permissions for a role.

Every `roles.yaml` in the roles bucket is read. Files that define the same
role id each add to that role's permissions, so a domain lists only what the
role may do in that domain.

A result is cached for five minutes under the fixed use `permissions`. Nothing
invalidates it sooner, with or without Redis, so a revoked permission can be
honoured for up to five minutes. What a hit skips, what Redis can add, and how
to read the counts are in the
[`@blossm/redis` README](../../../vendors/redis/README.md#efficiency).
