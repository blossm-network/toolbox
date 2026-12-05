Looks up permissions for a role.

Every `roles.yaml` in the roles bucket is read. Files that define the same
role id each add to that role's permissions, so a domain lists only what the
role may do in that domain.
