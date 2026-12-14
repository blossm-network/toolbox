What a Google Cloud project holds before a Blossm procedure can be deployed to it, and who sees to each part.

Everything here is said once and read by the builds a deployment generates, by `blossm secret create`, by `blossm project check` and by `blossm project setup`:

- `identities`, `pushIdentity`, `serviceAccount`, `serviceAgents`: the accounts every project has under the same name, and the ones Google makes.
- `names`, `secretsRing`: the names of a project's own registry, buckets, secrets key ring, Cloud SQL instance, each store's database, login and password secret, DNS zone and node secret, and of the identity a procedure alone runs as. `blossm init` writes them into config.yaml.
- `repositoryOf`: an Artifact Registry path as its parts.
- `projectSetup`: the choices config.yaml holds for making a project, read and checked. What the project is under and the account that pays for it are not among them, and are refused there.
- `expectations`: those two, as whoever runs `blossm project check` or `blossm project setup` gives them with `--parent` and `--billing-account`, each once and in its one form. Nothing else is a source for them, and nothing says them back.
- `apis`: the APIs a project has enabled.
- `grants`: the roles the build identity and the person deploying hold, each on the narrowest resource that takes it.
- `holds`, `lacking`, `unnamed`: whether a policy gives a member a role outright, which of some roles it does not, and what is said of a thing config.yaml does not name.
- `capabilities`: for each thing a deployment relies on, whether `bootstrap` (project setup), `deploy` (a procedure's own deployment) or `external` (a person) sees to it.
- `operations`, `prerequisites`: what each command of a generated build, and each flag it is given, asks of the project.
- `agentsOf`: the service agents a procedure's own deployment relies on.
- `baseline`: the project, its parent, its billing, the baseline APIs and the registry, as the rows `blossm project check` and `blossm project setup` read them by, with which of them setup may make READY, the two commands it runs to enable the APIs and create the registry, and the roles a person holds while it does. `blossm project setup` has been run against a stand-in for gcloud only, never against a real project. Its `bootstrap` is the order the first four reads of a project are made in, one at a time, and `apis.quota` the two APIs a project has on before a read of the project itself is charged to it.
- `standing`: what every project holds after the baseline, whatever is deployed to it: the build and push identities, the source, secrets and roles buckets, the secrets key ring and what the build identity and the person deploying hold on each and on the project, as rows read the same way, in the order setup reads them. Its `actions` are everything setup may do about them, in order: six commands that make a thing, then one `add-iam-policy-binding` command with `--condition=None` for each of twenty-two member and role pairs, named `<row>:<role>`. No action sets a policy whole or takes anything from one. Its `roles` are what a person holds while setup makes or gives any of it, its `authority` the row that asks for them, and its `agents` the rows that look for Google's own accounts, which nothing here makes or grants. A row says what conflicts and is never mended: an identity disabled or of another project, a bucket of another project, outside the region or open to the public, a policy open to everyone, and the build identity holding a role that is not its own there.
- `changes`: the baseline's actions and then those, by name: the whole of what setup can do to a project.
- `fixed`, `members`, `heldToSqlClient`: the names setup gives a project's things from its id and region alone, the build identity and the operator as a policy names them, and whether a binding of the build identity's leave to grant is held to its one condition.

None of `standing` has been run against a real project. What it takes `gcloud` to print is assumed: `projectId` and `disabled` for a service account, where an answer with no `projectId` is UNKNOWN and only one that names another project is in DRIFT, the whole resource name for a key ring, and `bindings` of `role`, `members` and `condition` for every policy. A bucket is read with `--raw` and taken as the Cloud Storage API documents it: `projectNumber`, `location`, `iamConfiguration.uniformBucketLevelAccess.enabled` and `iamConfiguration.publicAccessPrevention`, which is `enforced` or `inherited`. A bucket whose answer carries no `projectNumber` is UNKNOWN: only a number that is there and is another's is in DRIFT.

A deployment's own narrower rules stay where they are: its names, its key steps, its event rules and the grants it makes to a procedure's runtime identity.

## Adding a step to a generated build

A step that runs a command `operations` does not cover, or gives a covered command a flag its entry does not name, has no owner for what it needs. `prerequisites` refuses it, and the test `merge_cli_template/test/project_contract.js` fails. Add the command or the flag to `operations`: the APIs it calls, the capabilities it needs however it is run, and under `asks` what a flag brings with it. A capability that is new goes in `capabilities` under whoever sees to it.

The same test holds, written out by hand, what a build of each kind of procedure relies on. A step that comes to rely on something more fails it until the expectation there says so too.
