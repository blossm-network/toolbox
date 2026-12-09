What a Google Cloud project holds before a Blossm procedure can be deployed to it, and who sees to each part.

Everything here is said once and read by the builds a deployment generates, by `blossm secret create` and by `blossm project check`:

- `identities`, `pushIdentity`, `serviceAccount`, `serviceAgents`: the accounts every project has under the same name, and the ones Google makes.
- `names`, `secretsRing`: the names of a project's own registry, buckets and secrets key ring.
- `apis`: the APIs a project has enabled.
- `grants`: the roles the build identity and the person deploying hold, each on the narrowest resource that takes it.
- `capabilities`: for each thing a deployment relies on, whether `bootstrap` (project setup), `deploy` (a procedure's own deployment) or `external` (a person) sees to it.
- `operations`, `prerequisites`: what each command of a generated build asks of the project.

A deployment's own narrower rules stay where they are: its names, its key steps, its event rules and the grants it makes to a procedure's runtime identity.

## Adding a step to a generated build

A step that runs a command `operations` does not cover has no owner for what it needs. `prerequisites` refuses it, and the test `merge_cli_template/test/project_contract.js` fails. Add the command to `operations` with the APIs it calls and the capabilities it needs. A capability that is new goes in `capabilities` under whoever sees to it.
