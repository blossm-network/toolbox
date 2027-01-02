Merges the contents of a file with a template.

## Local store databases

Each generated event store uses `service_domain`, and each generated view store
uses `context_name` (or `name` without a context). `src/database_name.js` owns
this rule for production build descriptions and local Compose services. Main
procedures and their dependencies therefore use separate destination databases
instead of sharing collections in `testing`.

The Mongo initialization script creates the fixture user in `admin` and grants
`readWrite` and `dbAdmin` only for the generated database list. The local daemon
retains its existing standalone setup and local infrastructure bypass. No data
migration or replica-set bootstrap is performed. Authorization remains disabled
in the generated daemon, so the roles configure the fixture user without
enforcing access restrictions.

Run the package test script through the normal Lerna workflow. Offline checks
render the actual build and Compose descriptions and execute the initialization
shell script through an isolated `mongosh` double to verify the resulting role
grant. They do not establish live Mongo, Docker or Cloud Build behavior.

## PostgreSQL event stores

`defaults.eventStore: postgres` in `config.yaml` selects
`@blossm/postgres-event-store` for every event-store procedure. The application
still supplies only `blossm.yaml` and `handlers.js`. The generator copies the
CLI's `event_store/postgres/deploy/src` files over the default entrypoint, so the service package
depends on the PostgreSQL adapter instead of the Mongo one. `blossm init`
writes `postgres` for both stores. View stores are selected on their own,
below.

`src/postgres_env.js` owns the runtime variables: `PG_HOST`, `PG_DATABASE`,
`PG_USER`, `PG_MAX`, `PG_NAMESPACE` and `PG_PASSWORD`. The namespace is the
store's `service_domain` name from `src/database_name.js`.

A deployment reads `vendors.eventStore.postgres.connections.<env>` and fails
before a build is submitted if it is missing or invalid. `PG_HOST` is the
`/cloudsql/<instance>` socket directory, and Cloud Run binds `PG_PASSWORD` from
the pinned Secret Manager version. The password never enters the build
description. `src/deployment_config.js` owns that validation and the
`vendors.cloud.gcp` registry, identity, ingress and instance settings. Three
of them a deployment cannot be without, and it fails before a build is
written when one is missing: `registries.<env>`, an Artifact Registry path;
`buildServiceAccounts.<env>`, the identity builds run as; and
`runtimeServiceAccounts.<env>` in the procedure's own `blossm.yaml`. Nothing
stands in for one that is left out.

## PostgreSQL view stores

`defaults.viewStore: postgres` selects `@blossm/postgres-view-store` for every
view-store procedure, whatever the event store is on. The generator copies the
CLI's `view_store/postgres/deploy/src` files over the default entrypoint. An
overlay is chosen by the procedure being deployed: `defaults.eventStore` for
an event store, `defaults.viewStore` for a view store, none for anything else.

A view store reads the same `PG_*` variables. Its base integration suite
expects a 400 for a value a field does not take, where the MongoDB store gives
a 500 (`base_test/expectations.js`). Its namespace is the
`[context_]name` its MongoDB database would have. A deployment reads
`vendors.viewStore.postgres.connections.<env>`, never the event store's.
Give views a database, login and password secret of their own where they are
to be kept apart: nothing stops both entries naming the same ones. Before the first
revision starts, the store's runtime identity is granted
`roles/cloudsql.client` on the instance's project and
`roles/secretmanager.secretAccessor` on that one secret.

A PostgreSQL view store makes an index for each thing a view declares: its
text search, each unique index, each declared index's fields as a filter, and
each sort. It refuses a sort or a unique index on a list, and any index
option but `unique`, `sparse`, `partialFilterExpression`, `name` and
`weights`. The `@blossm/postgres-view-store` README says which reads each
index answers, and the rest of what differs from MongoDB.

A view's `testing.sorts` names declared indexes and, for each, its examples
first to last: `{ index: 0, order: [1, 0] }`. The examples differ in what they
are sorted by, since nothing says how equal rows are ordered, and are no more
than the 10,000 rows one read gives. The base suite reads them that way and
the other way round, with a context or none. For a view of many rows it
checks every row, and a page into each example written twice. A view of one
row gives only the first row of each direction, so that is what is checked.

Local builds give a PostgreSQL view store the same disposable fixture as a
PostgreSQL event store, each under its own namespace, and every pairing of
event and view backends is supported.

A store left on MongoDB with no `vendors.<store>.mongodb` settings fails
before any build with a message naming what to configure.

No service is attached through a VPC connector. A `config.yaml` that names
`vendors.cloud.gcp.vpcConnectors` or `vendors.cache`, whatever either says,
fails before a build is written.

Local Compose ignores the deployment connection. It starts a disposable
PostgreSQL 17 service with public fixture credentials, and the local entrypoint
signs blocks with an in-process key instead of KMS. A test-only build therefore
creates no KMS key, queue, topic, Scheduler job or IAM binding.

The CLI package's `test:integration` script starts the entrypoint the deploy
command renders, with the generated local environment, against the disposable
database named by `TEST_POSTGRES_URL`, and appends, reads and creates blocks
over loopback HTTP. For a PostgreSQL view store it starts the rendered
entrypoint the same way and runs the service's own base integration suite, the
one a build runs before it deploys. It links the service's declared dependencies to this
workspace's packages and runs no install, Docker, Cloud Build or `gcloud`. It
is excluded from the ordinary `test` script and does not establish registry
publication, the container image, Cloud SQL connectivity or IAM.

```sh
TEST_POSTGRES_URL=postgres://user:password@127.0.0.1:5432/database \
  npx lerna run test:integration --scope @blossm/cli --stream
```

## Private network per procedure

A procedure that must reach something with no public address names a VPC
network and subnet in its `blossm.yaml`, per environment:

```yaml
vpcEgress:
  development:
    network: updates
    subnet: updates-push
```

The service is deployed with Direct VPC egress into that subnet
(`--network`, `--subnet`, `--vpc-egress=private-ranges-only`): only traffic to
private addresses goes through the network, and everything else leaves as
before. A firewall rule in that network can then admit the subnet's range and
nothing else. Cloud Run offers no narrower source to match on, so give each
such procedure a subnet of its own.

`cloudRun` in `src/deployment_config.js` owns the rule, and
`src/write_build/cloud_run_attachment.js` the arguments. A service has the
procedure's network; else, for one of the six kinds that use the cache with
`projectSetup.<env>.serviceNetworking.redis` on, the services' network under
the cache's tag and the cache's two secrets; else neither. With
`projectSetup.<env>.serviceNetworking.fixedEgress` on (`egress`), every kind
of `serviceNetwork.egress.kinds` without a network of its own is on the
services' network with `--vpc-egress=all-traffic`, so it leaves by the
project's one outbound address, and carries the cache's tag only where it
is attached. The two stores are not among them: they reach PostgreSQL by
the Cloud SQL connector over a public address. A procedure on the services'
network that names a region other than the default is refused. Every deploy says
which network, with `--clear-network` and `--clear-network-tags` for what is
not in use, because Cloud Run keeps all of it across deploys. A procedure's
own network always wins. The cache has three states: attached (`redis`);
detached (`redisDetached`), where config.yaml has the switches and the
service is not attached, which unbinds the two secrets by name with
`--remove-secrets`; and neither, where config.yaml has no switches and a
deploy names nothing of the cache. No build removes what a runtime identity
holds on the two secrets: `blossm project check` reports it for a detached
procedure, and a person removes it once no old revision receives traffic. Secrets are added and removed by name
(`--update-secrets`, `--remove-secrets`), never replaced as a whole. An
environment the map does not name is as one with no map. A configured map that is null, empty, or that holds an
entry without a valid `network` and `subnet` fails before a build is
submitted. The network, subnet and firewall are operator setup; the deployment
creates none of them.

## Runtime identity per procedure

Each procedure names the identity it alone runs as in its `blossm.yaml`. No
two procedures of a workspace may name the same one for an environment:
`ownRuntimeAccounts` in `src/deployment_config.js` refuses that before
anything is written, naming the two by where they are.

```yaml
runtimeServiceAccounts:
  development: session-start@development-12345.iam.gserviceaccount.com
```

`cloudRun` in `src/deployment_config.js` owns the rule, for every procedure
kind. The map must name the environment being deployed. One that is missing,
null, empty, not a map, that holds any entry that is not a service account
email, or that does not name the environment fails before a build is written
or submitted. An email is a name Google makes an account under, at its project: a lower
case letter, then letters, digits and dashes, 6 to 30 characters, not ending
in a dash. `config.yaml` names no account for procedures to share: a
`vendors.cloud.gcp.runtimeServiceAccounts` there is refused, whatever it
holds, by a deployment, by `blossm <procedure> execute` and by
`blossm project check`.

This is the only Cloud Run setting a procedure names for itself. The registry, build
identity, ingress and instance settings stay per environment in
`config.yaml`. An event store's own grants in the next section follow whichever
identity was selected. The build identity needs `iam.serviceAccounts.actAs` on
each runtime identity it deploys.

## Access granted by each deployment

Every deployment grants the access its own procedure needs, so no service
needs an operator to run an IAM command after it deploys. The grants are
additive and repeat without effect on a redeploy. Event stores are covered in
the next section.

| Grant                              | To                                              | On                                                                                         |
| ---------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `roles/run.invoker`                | the procedure's runtime identity                | the procedure's own service, unless it is a public gateway                                 |
| `roles/run.invoker`                | the procedure's runtime identity                | each service it calls                                                                      |
| `roles/cloudtasks.enqueuer`        | the runtime identity of a command or projection | the queue of each store, command or view store it calls, and a projection's own play queue |
| the role for each declared key use | the procedure's runtime identity                | that Cloud KMS key                                                                         |

The services a procedure calls are read from its `blossm.yaml`: a gateway's
routes in its own network, a command's own event store unless
`testing.store` is `false`, the event stores of a command's or projection's
`events`, a projection's view store, and
every entry of `testing.dependencies` that names a procedure and has neither
`mocks` nor a `network`. A gateway in the core network with a strict route
also reaches the four core facts its authorization reads. A projection in the
core network also reaches the `push` command of `system.updates` and the
`principals` fact of `core.group`, to push a written view's update; it calls
that command and never queues it, so it gets no grant on its queue. A view
store with `group: true` in the core network reaches the `groups` fact of
`core.principal`, which it asks as the caller on every read but a bootstrap one; a view gateway's
suite gets a stand-in for that fact, as a view store's own suite does. A
projection's suite adds groups to an event only when its step names them
(`groupsAdded`). A called service
must already be deployed, which the integration suites require anyway.

### Event subscriptions

A projection or a command that declares `events` is pushed a notice of each
such event. `src/event_rules.js` owns what the block comes to: one rule per
action, with the id `<action>.<domain>.<service>`, which is also the name of
the topic the event store publishes that action to. Nothing else names a rule.
`src/write_build/event_delivery.js` makes everything below for both kinds from
those rules, with `event_subscriptions.js` and
`steps/create_pubsub_subscription.js`.

| Grant                     | To                                              | On                                    | For                    |
| ------------------------- | ----------------------------------------------- | ------------------------------------- | ---------------------- |
| `roles/run.invoker`       | `cloud-run-pubsub-invoker@<project>`            | the procedure's own service           | projection and command |
| `roles/pubsub.publisher`  | `service-<number>@gcp-sa-pubsub`, Pub/Sub's own | the topic `event-dead-letters`        | projection and command |
| `roles/pubsub.subscriber` | the same account                                | each of the procedure's subscriptions | projection and command |

The push identity gets nothing but the leave to call the service. Pub/Sub's
own account needs the other two to move a notice that keeps failing to the
dead letters and take it off the subscription.

Both kinds are delivered the one way `delivery` in `src/event_rules.js`
states, and `test/event_subscriptions.js` holds every argument. A subscription
waits 600 seconds for an answer, tries again after 10 to 600 seconds, moves a
notice to the project's one `event-dead-letters` topic after about 20
attempts, which Pub/Sub counts as best it can, keeps an unacknowledged notice
for 7 days and never expires. A projection is pushed at its service's address
and a command at `/_events/<rule id>` on its own, with the id encoded as one
path segment. Either build creates the dead-letter topic and its one pull
subscription if the project has neither, so a workspace with no command that
runs on events has them too. That subscription keeps a dead letter for 31
days, the longest Pub/Sub allows.

A subscription of the same name that is already there, a projection's, a
command's or the dead letters', is kept only if it is on the same topic and,
for a push, pushes to the same place. Otherwise the build stops instead of
replacing it. One that matches is updated to the acknowledgement deadline,
retry, dead-letter policy, retention and expiry stated above, so a redeploy
brings a subscription made by an earlier version up to date. Its push
identity and labels are not changed. A procedure without `events` gets none
of this.

A command's `events` are checked before its build writes anything. The build
is refused when an entry holds a member other than `domain`, `service` and
`actions`, when `actions` is empty, when an event is stated twice, when the
event store or the action is not in the workspace, when the workspace's event
stores are not PostgreSQL, when the command's timeout is longer than 600
seconds, and when `rules` is written by hand. Whether a command writes an
event it runs on cannot be read from `blossm.yaml`; the command's runtime
refuses such a write when it is tried.

The build writes the rules to the command's `config.json` as `rules`. The
entrypoint gives them to `@blossm/command` with the functions that read an
exact event and read and write a named step, and the command's suite reads
them to know where to push. Locally the event stores of `events` are started
beside the command as a projection's are, on PostgreSQL, with no Pub/Sub: the
suite posts each notice itself.

One-time project setup, and how to look at and send again what lands in the
dead letters, are in the [setup guide](../../../../README.md#event-subscriptions).

A procedure that uses a Cloud KMS key declares it:

```yaml
keys:
  - ring: jwt
    name: access
    use: sign # sign, verify, encrypt or decrypt
    location: global # the default
```

`sign` grants `roles/cloudkms.signer` and `roles/cloudkms.viewer`. A signer
uses the key's newest enabled ML-DSA version, which it finds by listing the
key's versions; the viewer role allows that and reads no key material. `verify`
grants `roles/cloudkms.publicKeyViewer` and `roles/cloudkms.viewer` so
verifiers can cache the enabled version set and reject unknown `kid`s locally
without calling `getPublicKey`.

Signing keys are ML-DSA-65 (`pq-sign-ml-dsa-65`), the NIST post-quantum
signature. To rotate one, add a version: signers move to it within five
minutes. To revoke what a version signed, disable it: verifiers stop accepting
it within five minutes. Nothing is redeployed either way, except that a running
event store keeps the version it started with until its next instance.

A procedure is also given read (`roles/storage.objectViewer`) of the buckets
it uses, worked out from what it already declares:

- the secrets bucket, if it declares a key in the `secrets-bucket` ring with
  `use: decrypt`. A secret is a file in that bucket encrypted with that key.
- the roles bucket, if it is a gateway with a strict route that requires a
  privilege. That route looks the caller's roles up in the bucket.

The build identity takes the same read for itself, like the key grants below.
The role is the project contract's `grants.deploy.bucketRead`, said once
there. The build identity's `roles/storage.objectViewer` on the secrets and
roles buckets is deployment-owned optional state: setup never grants or
removes it, its absence is not `MISSING`, its presence is not `DRIFT`, and
every other unlisted build role remains `DRIFT`.

To make these grants it needs leave to change the access of those two
buckets: `roles/storage.admin` on each, which `blossm project setup` gives
it.

Known risk: whoever can change a bucket's access can give themselves all of
it, so the build identity can now read, replace and delete the objects of
both buckets. It already administers the keys the secrets are encrypted
with, so this adds the ability to replace or delete them, not to read them.

The build identity takes the same key grants for itself at the start
of every build, dry runs included, because the integration suites use the real
keys. It can do so with the `roles/cloudkms.admin` it already needs.

`blossm deploy` itself creates a configured runtime identity that does not
exist yet and lets the build identity deploy as it
(`roles/iam.serviceAccountUser` on that one account). It does this with the
credentials of the person deploying, before submitting the build, so the build
identity holds no authority over service accounts. That first deployment needs
a deployer who may create service accounts and set their policy, for example
`roles/iam.serviceAccountAdmin`. Later deployments only need to read the
identity's policy (`iam.serviceAccounts.getIamPolicy`): an identity that
already exists, and already may act as itself if it queues tasks, is left
unchanged.

### Task queues

Each build creates the queues its procedure answers and then updates them, so
a queue that is already there is set the same way as a new one. Its rate and
concurrency are its own. Its retry and logging policy is the one
`@blossm/task-queue` states for every queue, written by
`steps/queue_settings.js`: 200 attempts, no limit on a task's age, a backoff
of 10 seconds that doubles 8 times and then stays at an hour, and every
attempt logged. That is about 8 days of attempts for a task that always
fails, without a hot loop. `test/queues.js` holds every argument for each of
the seven queues.

Cloud Tasks keeps no dead letters. A task whose 200th attempt fails is
deleted, and the service that failed it writes one structured
`cloud_task_terminal_failure` entry; see `@blossm/express-middleware`. The
entry makes the loss visible. It does not make the work recoverable, and it
is a hint to check against Cloud Tasks' own attempt log, not proof.

## Event-store deployment IAM

`src/write_build/event_store.js` owns the resource grants of a deployed event
store, for both the PostgreSQL and Mongo adapters. Every deploying build runs
`add-iam-policy-binding` for each grant, so a redeploy reconciles them and
other bindings on the same resource, conditional ones included, are kept. A
failed grant fails the build. A test-only (dry run) build and local Compose add
no grant.

Every grant is unconditional. The KMS key, service-account and Cloud Run
commands pass `--condition=None`, so a policy that already holds conditional
bindings does not stop a non-interactive build. The GA Pub/Sub topic and Cloud
Tasks queue commands have no `--condition` flag and are run without one. What
they do on a topic or queue whose policy already holds a conditional binding is
not established here. Command references:

- [`gcloud kms keys add-iam-policy-binding`](https://cloud.google.com/sdk/gcloud/reference/kms/keys/add-iam-policy-binding)
- [`gcloud iam service-accounts add-iam-policy-binding`](https://cloud.google.com/sdk/gcloud/reference/iam/service-accounts/add-iam-policy-binding)
- [`gcloud run services add-iam-policy-binding`](https://cloud.google.com/sdk/gcloud/reference/run/services/add-iam-policy-binding)
- [`gcloud pubsub topics add-iam-policy-binding`](https://cloud.google.com/sdk/gcloud/reference/pubsub/topics/add-iam-policy-binding)
- [`gcloud tasks queues add-iam-policy-binding`](https://cloud.google.com/sdk/gcloud/reference/tasks/queues/add-iam-policy-binding)

The runtime identity is the one the procedure names, see
[Runtime identity per procedure](#runtime-identity-per-procedure).

| Member  | Role                                 | Resource                                            | Stores          |
| ------- | ------------------------------------ | --------------------------------------------------- | --------------- |
| runtime | `roles/cloudkms.cryptoKeyEncrypter`  | key `private` in ring `<serviceName>-blockchain`    | private only    |
| runtime | `roles/cloudkms.signer`              | key `producer` in the same ring                     | all             |
| runtime | `roles/cloudkms.publicKeyViewer`     | key `producer` in the same ring                     | all             |
| runtime | `roles/cloudkms.viewer`              | key `producer` in the same ring                     | all             |
| runtime | `roles/pubsub.publisher`             | each topic `<action>.<domain>.<service>`            | all             |
| runtime | `roles/cloudtasks.enqueuer`          | queue `event-store-<service>-<domain>-create-block` | all             |
| runtime | `roles/cloudsql.client`              | the project                                         | PostgreSQL only |
| runtime | `roles/secretmanager.secretAccessor` | the pinned `passwordSecret`                         | PostgreSQL only |
| runtime | `roles/run.invoker`                  | the store's Cloud Run service                       | all             |

Only event stores receive these keys and the KMS, Pub/Sub and queue grants. A
PostgreSQL view store's identity receives the two PostgreSQL grants as well,
for its own instance and secret. The builds of other
procedure kinds are not affected by `isPublic`.

Queues, topics and the runtime grants are applied before `gcloud run deploy`,
because the store publishes pending events when it starts. The invoker grant
needs the service to exist, so it follows the deploy and precedes both
Scheduler jobs.

### Private and public stores

A store is public when its `blossm.yaml` sets `isPublic` to a truthy value,
and private otherwise, which is the default. The generator reads the value
from the same parsed `blossm.yaml` that is written to the service's
`config.json`, and both store entrypoints pass `config.isPublic || false` to
the adapter, so the build and the deployed store always agree.

`isPublic` decides one thing: whether block creation encrypts. A private store
encrypts each event payload and snapshot state in the block it exports, using
the `private` key. A public store exports them in the clear and never calls
that key. So the build of a public store does not create the `private` key and
does not grant `roles/cloudkms.cryptoKeyEncrypter`. Every store signs its
blocks, so the key ring, the `producer` key and its three grants are the same
for both.

`vendors.cloud.gcp.cpu.<env>` sets the CPU of every service in that
environment: a fraction from 0.08, or 1, 2, 4, 6 or 8. Without it Cloud Run
gives one CPU. Cloud Run counts each service's CPU times its most instances
against a regional quota, so a project with many small services fits by
giving each a fraction. Under one CPU a service is deployed with
`--concurrency=1`, which Cloud Run requires: each instance serves one request
at a time, and more than 512Mi of memory needs at least half a CPU.

`isPublic` does not make the Cloud Run service public. Every store is deployed
with `--no-allow-unauthenticated --invoker-iam-check` and the configured
ingress, and the only invoker the build adds is the store's own runtime identity.

Only the command, fact and view gateways are public. They are deployed with
`--no-invoker-iam-check` and ingress `all`: Cloud Run skips the invoker check
for that one service and no `allUsers` binding is written. An organization
that enforces domain restricted sharing
(`constraints/iam.allowedPolicyMemberDomains`, the default since 2024) rejects
that binding, and `gcloud run deploy --allow-unauthenticated` then only warns
and leaves the gateway private. An organization that enforces
`constraints/run.managed.requireInvokerIam` rejects the gateway deployment
instead, and needs an exception for the project.

The build only adds. When a private store is redeployed as public, its
existing `private` key, that key's versions and the runtime's encrypter
binding are left in place: the build has no step that deletes a key or removes
a binding. The public store no longer uses them. Blocks the store exported
while private stay encrypted with that key. Revoking old access or disabling
key versions requires a separate operator decision. A public store redeployed
as private gets the key and the grant on that deploy.

IAM changes propagate eventually. A build that succeeds has submitted every
grant, which is not evidence that each one is in effect yet or that the store
can use it. A request made shortly after the first deploy can still be denied,
and live verification of the store remains a separate operator step.

### What the build identity holds

The build never grants itself authority. Before the first deploy the build
identity (`buildServiceAccounts.<env>`) holds these permissions in the
deployment project. `blossm project setup` gives it the predefined project
roles named below, and `blossm deploy` gives it `roles/iam.serviceAccountUser`
on each runtime identity:

| For                                                          | Permissions                                                            |
| ------------------------------------------------------------ | ---------------------------------------------------------------------- |
| KMS key grants                                               | `cloudkms.cryptoKeys.getIamPolicy`, `cloudkms.cryptoKeys.setIamPolicy` |
| Topic grants                                                 | `pubsub.topics.getIamPolicy`, `pubsub.topics.setIamPolicy`             |
| Queue grant                                                  | `cloudtasks.queues.getIamPolicy`, `cloudtasks.queues.setIamPolicy`     |
| Service invoker grant                                        | `run.services.getIamPolicy`, `run.services.setIamPolicy`               |
| Deploying as the runtime, and Scheduler jobs that call as it | `iam.serviceAccounts.actAs` on the runtime identity                    |

Predefined roles that hold the policy permissions are `roles/cloudkms.admin`,
`roles/pubsub.admin`, `roles/cloudtasks.queueAdmin` and `roles/run.admin`.
`roles/iam.serviceAccountUser` holds `iam.serviceAccounts.actAs`, and the build
identity needs it on the runtime identity: the build deploys the service as
that account and creates both Scheduler jobs with it as their OIDC account.
The runtime's own `roles/iam.serviceAccountUser` grant on itself covers the
tasks the store enqueues, not the build. Making it takes
`iam.serviceAccounts.getIamPolicy` and `iam.serviceAccounts.setIamPolicy` on
the runtime identity, which are the deployer's and not the build identity's:
`blossm deploy` makes it with the deployer's credentials before it submits
the build. The table's permissions are in
addition to what the build already needs to create keys, topics, queues,
Scheduler jobs and the service. The Cloud Tasks and Cloud Scheduler service
agents must be able to mint the runtime identity's OIDC tokens.

### One identity per service, none shared

A task or a Scheduler job is delivered as the service that queued or owns it.
No account is shared between services, so a service's invoker list names
exactly the services that may reach it, whether they call it directly or
through a queue.

The running service reads its own identity from the metadata server, so it
can only name the account its revision really runs as.

To queue a task as itself, a service needs `roles/iam.serviceAccountUser` on
its own account. A build has no authority over service accounts, so
`blossm deploy` makes that one grant with the deployer's credentials before
submitting the build, for every service whose build gives it a queue and
that does not hold it yet. To make it the deployer needs
`iam.serviceAccounts.setIamPolicy` on the runtime identity, for example
`roles/iam.serviceAccountAdmin`; without it the deployment stops before the
build. Every service has an identity of its own to make it on: a procedure
that names none is refused before anything is built.

The build does not grant:

- The Cloud SQL instance, each store's database and its password secret,
  which `blossm project setup` makes, and the database login, which the
  operator makes in SQL. See
  [A store kept in PostgreSQL](../../../../README.md#a-store-kept-in-postgresql).
- For Mongo stores, the secret bucket and its KMS key.
- `roles/cloudtasks.enqueuer` on the `event-store-<service>-<domain>` queue for
  the services that enqueue `add` on it. Those callers, not the store, hold
  that grant.

#### What the build identity needs for a PostgreSQL store

Cloud SQL has no access policy per instance, so `roles/cloudsql.client` is
bound on the project, and binding there takes
`resourcemanager.projects.setIamPolicy`. The build identity holds that through
`roles/resourcemanager.projectIamAdmin` under the condition
`grant-cloudsql-client-only`, which lets it grant this one role and no other,
and holds `roles/secretmanager.admin` on each password secret. `blossm project
setup` gives both, once per environment.

Known risk: the build identity can now give any account in the project the
Cloud SQL client role and access to the password secret, itself included. It
could already reach the password by deploying a service that runs as a
store's identity, so this adds no new reach, but it is one step shorter.
Reference: [setting limits on granting roles](https://cloud.google.com/iam/docs/setting-limits-on-granting-roles).

`test/event_store_iam.js` runs the generated steps against a `gcloud` double
and holds the exact grants and flags, their order, both identities, both
adapters, private and public stores, the dry run, a redeploy and a failed
grant. `packages/cli/blossm/test/postgres_event_store.js` runs the whole deploy
command for a private and a public store on each adapter and compares the
rendered `build.yaml` with the rendered `config.json` and entrypoint. The double rejects a KMS
key, service-account or Cloud Run binding without `--condition=None`, and a
topic or queue binding with any condition. It does not establish live IAM
behavior.

## Gateways behind a load balancer

By default Cloud Run maps a gateway's hostname straight onto its service, and
nothing limits how fast a client may call it. Naming a load balancer for an
environment puts every gateway of that environment behind a global external
Application Load Balancer, where a Cloud Armor policy can limit and block
requests before they reach a service:

```yaml
vendors:
  cloud:
    gcp:
      loadBalancers:
        production:
          urlMap: gateways
          certificateMap: gateways
          securityPolicy: gateways
          address: 203.0.113.7
```

All four are required. A partial or malformed entry fails before a build is
written. An environment without an entry keeps the direct mapping.

### What each gateway build adds

Each is named after the gateway's Cloud Run service and is safe to repeat.

| Order | Resource                                                                            | Purpose                                                                        |
| ----- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1     | the service, with ingress `internal-and-cloud-load-balancing`                       | refuses requests from the internet that did not come through the load balancer |
| 2     | a serverless network endpoint group                                                 | points the load balancer at the service                                        |
| 3     | a global backend service                                                            | the unit the policy attaches to                                                |
| 4     | the security policy on that backend, set on every build                             | the rate limit                                                                 |
| 5     | the endpoint group as the backend's only backend                                    |                                                                                |
| 6     | a Google-managed certificate for the hostname, and its entry in the certificate map | TLS                                                                            |
| 7     | a host rule and path matcher in the url map                                         | routes the hostname to the backend                                             |
| 8     | an `A` record for the hostname                                                      | points it at the load balancer                                                 |

The policy is attached before the hostname is routed, so a gateway is never
reachable without it. The ingress setting is what makes the policy binding:
without it a client could call the service's `run.app` address directly.
Callers inside the project's own network can still do that, and the policy
does not see them.

The policy is attached to each gateway's backend separately, so a limit
counts a client's requests to one gateway, not to all of them together.

No domain mapping and no `CNAME` is written. A gateway that was deployed with
the direct mapping keeps its old mapping and `CNAME` until an operator removes
them; the `A` record cannot be created while the `CNAME` exists.

Two gateway builds that edit the url map at the same moment can collide. The
one that loses fails at step 7 and succeeds when run again.

A certificate is issued once the hostname resolves to the load balancer, which
can take some minutes after a gateway's first build.

### What the operator creates once per environment

A reserved global address, the security policy and its rules, the certificate
map, the url map, a target HTTPS proxy joining the url map and the certificate
map, and a forwarding rule on port 443 for the address. The url map needs a
default for hostnames no gateway owns.

The rate limit lives in the security policy, not in this repository. A rule
of action `throttle` or `rate-based-ban` keyed on `IP` covers every gateway
the policy is attached to.

### What the build identity needs

Beyond its existing roles: permission to create network endpoint groups and
backend services, to edit the url map, to use the security policy
(`compute.securityPolicies.use` and `compute.backendServices.setSecurityPolicy`),
to create Certificate Manager certificates and map entries, and to write `A`
records in the zone.

### The caller's address

A gateway's `CLIENT_ADDRESS_HOPS` is the number of addresses Google appends
to `X-Forwarded-For` before a request reaches the service: the caller's, and
then the load balancer's when there is one. Anything earlier in the header
was sent by the caller and cannot be trusted. A command gateway does not
start when the value is set to anything but a positive whole number.

A command gateway never passes that address on. It names the caller with
`@blossm/caller-hmac`: an HMAC-SHA-256 of the address (an IPv4 address whole,
an IPv6 address down to its /64) under the secret `caller-hmac-key`, as 64
lowercase hex characters. That name is the request's `tx.callerHmac`, the
`callerHmac` a command's `main` is handed, and what every event the request
writes keeps in its `tx`. The address is in none of them, and a store refuses
a `tx.callerHmac` of any other shape. A request whose address can't be read
has no `callerHmac`.

The secret is one long random text for each network and environment, shared
by all its command gateways so that one caller has one name. Make it once,
before the first command gateway is built:

```
"$(npm root)/.bin/blossm" secret create caller-hmac-key -m "$(openssl rand -hex 32)" -e <environment>
```

A command gateway reads the secret before it listens, so its build opens by
granting leave to decrypt the secret's key (`secrets-bucket/caller-hmac-key`)
and to read the secrets bucket: to the build identity, which starts the
gateway for the suites, and, when the build deploys, to the gateway's runtime
identity, ahead of `gcloud run deploy`. `src/gateway_keys.js` names the key,
so no gateway declares it. No other procedure's build is given these steps.

Whoever can read the secret can make a name for any address, so it is granted
only to identities that are named. A command gateway must have a build
identity (`buildServiceAccounts.<env>` in `config.yaml`) and a runtime
identity of its own (`runtimeServiceAccounts.<env>` in its `blossm.yaml`).
Without both the template is refused before a build
is written, and the secret is never granted to a project default account.
The build identity has to be allowed to set access on the key and the bucket.
A new
version of the wrapping key changes nothing. Replacing the secret's text
changes every caller's name at once: counts kept against the old names are
left behind, so replace it only when it has leaked.

## Integration suites in generated builds

`src/write_build/steps/integration_suite.js` owns how every procedure's build
runs `test:base-integration` and `test:integration`.

A deploying build runs each suite directly. The first failure stops the build
before any image push or deploy step.

A test-only (dry run) build keeps going so the container logs are printed. Each
suite records its exit status in a reserved `.blossm-dry-run-status-<script>`
workspace file, and that step succeeds only if the record was written. The final
step runs `docker compose logs` and then fails the build unless every suite the
build ran recorded exactly `0`. A missing, empty or unreadable record counts as
a failure, and a test failure is reported even when printing logs also fails.
Cloud Build substitutes dollars in step args, so the owner doubles every shell
dollar; the generated args never contain a bare one.
`test/dry_run_suites.js` executes the generated shell against `npm` and
`docker` doubles to hold these cases, after rejecting any bare dollar and
undoing the doubling the way Cloud Build does.

A command gateway's base suite posts to every command it routes. The generator
copies the first payload under `testing.validate.ok` of each of the gateway's
own commands into the gateway's `config.json` as `testing.payloads`, and the
suite sends it, so the request passes validation and reaches the command's
logic and its store. A command without an example is sent an empty payload.
The suite requires a response that is not 401 and is below 500, not a success:
a command that needs earlier state answers a valid payload with a 4xx.

A route with `network: $core`, in a network that is not its own core, leaves
through the core's command gateway. The build adds one stand-in per such
gateway, at `c.<domain>.<service>.<local core network>`, answering every
route sent there: 401 for a route kept by another key than the access key,
and 202 for any other. The suite requires 401 of the first kind. Without
token protection, as the stock `challenge.answer` is, it calls the route once
and the stand-in's 401 is what comes back. With it, the suite makes its three
attempts and the gateway itself refuses each, so the stand-in is not
reached. No
`blossm.yaml` states it, and it is no part of what the deployed gateway is
granted to call. A passing suite shows that the gateway starts, serves each
forwarded route and sends it to the core gateway's host and path. It shows
nothing of the core's own route, the node's credentials or the core's
authorization. A route to any other network has no stand-in.

In a network that is not its own core, the build's integration suites are
the only thing that reads the core's registry. `core.registries.<env>` is
where Compose pulls the core's own procedures a suite depends on, and
nothing else is taken from it: the image a build makes is built, pushed to
and deployed from the network's own `registries.<env>`. No generated build
changes a repository's policy, the core's or its own. The build identity's
leave to read the core's repository is given beforehand, by the core's owner
or by `blossm project setup --core-project`, and `@blossm/gcp-project-contract`
has the Compose step rely on it as `coreRegistryRead`.

A forwarded route kept by another key than the access key, with protection
`none` or `context`, is given no check of its token by the forwarding
gateway: the token is signed by a key only the core has, so the gateway
sends it on as it came and the core's gateway checks it. The forwarding
gateway needs no key of that name. `@blossm/command-gateway` states the rule
for every key and protection. The suite sends such a route no token, so it
shows nothing of this; `@blossm/command-gateway`'s own tests do.

## What `testing` may hold

`src/testing_contract.js` owns what a procedure's `testing` block may hold, by
kind of procedure. The build reads `blossm.yaml`, checks the block against it,
and only then adds its own defaults. A member is listed there only because the
build of that kind reads it, and each kind names the files that do;
`test/testing_contract.js` fails when a listed member appears in none of them.

A member that is not listed stops the build, with where it is:
`testing.steps[0].revokeKeys is not read: the command answers with `revoke`;
write `revoke`.` So does one that another kind runs, such as `normalize` on a
fact, which has no normalizer. The contents of a payload, a response, a state,
a context, a query or a result are not looked into.

| Kind                            | Members of `testing`                                      |
| ------------------------------- | --------------------------------------------------------- |
| command                         | `dependencies`, `store`, `validate`, `normalize`, `steps` |
| fact, view-composite            | `dependencies`, `steps`                                   |
| event-store                     | `dependencies`, `examples` (two or more), `handlers`      |
| projection                      | `dependencies`, `handlers`, `steps`                       |
| view-store                      | `examples`, `empty`, `sorts`                              |
| command, fact and view gateways | `context`                                                 |
| job                             | `dependencies`                                            |

A command step that states an `event`, as `action`, `domain` and `service`, is
the command run because that event was saved, with no request. It is written
as a projection step's `event` is, and must be one of the command's `events`.
The step's `root`, `payload`, `context` and `claims` are the event's. The
suite saves the event to its store, makes its notice with the event store's
own builder (`template/base_test/pubsub.js`), and posts it to the rule's route
once, once more, and then twice at the same time. Each is held to the step's
`code`, 204 for work that finishes, and none after the first may add an event
to any event store beside the command. The suite then runs the work again in
its own process with the stored completion hidden, through
`@blossm/command-event/rerun.js`, which fails if a step writes anything that
is not already stored. A step with an `event` may not state `options`,
`idempotency`, `callerHmac`, `response`, `tokens` or `revoke`: a push carries and
answers none of them. A `code` other than 204 is held once and nothing more is
done.

Where a suite reads one of two members, the contract takes only one: a
projection step's `result` holds `value` or `values`, never both or neither.
A handler example names no `action`: a handler is not given the action that
was played, so the member is refused. A view store example may
hold a `query` from the third on; the first two are read by their id. A fact
or view composite step is held to its `code`, or to 200 when it states none,
whether or not it states a `response`. A projection's `value` is checked
whenever it is written, a false one too.

A list of cases must hold at least one, and written empty or blank it is
refused, since it would run nothing: `steps`, `normalize`, `validate.ok` and
`validate.bad`, `handlers` and a handler's `examples`, a projection example's
`readFact.calls`, `sorts`, a dependency's `mocks` and a mock's
`calls`. An event store's and a view store's `examples` hold two or more. A
list may be empty where that says something: `dependencies` (none), `pre`
(nothing written first), a projection result's `values` (the view must then be
empty) and a step's `tokens` or `revoke`.

A dependency is held to what the build reads for its `procedure`:

| `procedure`             | Members                                           | A mock           |
| ----------------------- | ------------------------------------------------- | ---------------- |
| `http`                  | `host`, `port`, `mocks`                           | `method`, `path` |
| `command-gateway`       | `domain`, `service`, `mocks`                      | `command`        |
| `view-gateway`          | `context`, `mocks`                                | `view`           |
| `fact-gateway`          | `domain`, `service`, `network`, `mocks`           | `fact`           |
| any other, with `mocks` | `name`, `domain`, `service`, `context`, `mocks`   | `method`, `path` |
| any other, without      | `name`, `domain`, `service`, `context`, `network` |                  |

Every mock also takes `code`, `response` and `calls`, each call a `code` and
a `response`. A stand-in sends a stated response as it is, a false or empty
one too.

A dependency states a `procedure` the build can run or stand in for:
`event-store`, `command`, `fact`, `view-store`, `view-composite`, `http` or
one of the three gateways. Any other name is refused, a misspelt one too.

Each dependency is a service of its own in the build's Compose file, and of
two with one key the build would keep the later. So two stand-ins at one host
are refused, and two procedures with one service key: the same procedure
twice, the same one from two networks, or two whose names join to the same
key (`a-b` with `c`, and `a` with `b-c`). `src/stand_in.js` owns a stand-in's
host and routes and `src/write_compose/service_key.js` a procedure's key, for
the build and for this check. A stated stand-in for a procedure the build
itself runs, stated or added (a command's own store), is refused when the
build resolves its dependencies, since its mocks would answer nothing. So is
one where the build adds a different stand-in of its own (a projection's
`push` command): the build's would replace it. Stated as the build adds it,
it is taken.

A mock's `path` is taken as written, not as a pattern. It is left out, or is
`*`, or starts with `/` and holds none of `: * ? + ( )`. Any other is refused:
`api` would be a route no request reaches, and `/*` a pattern.

A mock answers its path and everything under it, whatever the case, and the
path `*` answers every path. The first mock of a method that answers a request
is the only one that does. So two mocks of one method are refused when their
paths are the same ignoring case, or when one is the start of the other
segment by segment (`/a` and `/a/b`, or no path and any path), and `*` is
refused unless it is the last of its method. For one answer after another, a
mock states `calls`. A mock that states no `code` answers 200, and a number is
sent as the body.

Some members are read only when another says so, and are refused otherwise. A
projection step's `payload`, `groupsAdded` and `context` go into the event the
step writes, which it writes only when its `event` names an `action`; its
`context` and `result.context` are given only to a view that has a `context`.
A gateway's `testing.context` goes into the token a route is called with, so
it is refused when every route has `protection: none`. A command's `store` is
`true` or `false`. Its `validate` holds `ok`, whose first payload is also
what a `bad` one is made from. A view store's `empty` is a map, of what a store
with nothing written reads as; `{}` checks only that nothing is there.

A command step states a `code`, and any of `response`, `tokens` and `revoke`.
Each is checked whether or not the others are there: `response` against the
body, `tokens` against its `_tokens` and `revoke` against its `_revoke`, all
with `template/base_test/assert_response.js`, so what is written must be there
and a value left blank only has to be present. A step's `idempotency` is sent
as the request's `headers.idempotency`, so two steps that state the same value
are one request sent twice. A command that declares
`normalize` cases and has no `normalize.js` fails its unit suite before any
test: `testing.normalize is declared but this command has no normalize.js`.

An event store's suite writes every example to one new root, in order. After
each it expects a 204, a count one higher, and an aggregate whose state holds
each top-level field of the example's `result`, or of its `payload` where it
states no `result`. A handler that leaves anything but its payload needs a
`result`: the state once the examples up to and including that one have been
applied. The suite also sends a wrong value for every field of the schema. It
puts the value into an example that holds the field, or into the first example
when none does, so no field is passed over. A field that is a map of fields
is sent each of its children wrong, then a value that is no map; one that is
a single field with options is sent wrong whole. `hasOptions` of
`@blossm/format-mongodb-schema`, the formatter both stores build their schema
with, says which a field with a `type` in it is: `{ type: String, unique:
true }` is one field, and `{ ip: String, type: { type: String } }` a map with
a child called `type`. A field declared `Object`, or a list of them, takes any
value, so none is sent.

### Known limits

- What a redeploy sets again on an event subscription that is already
  there, and what it leaves, is in the root README's
  [Event subscriptions](../../../../README.md#event-subscriptions).
- `calls` does not check how many calls were made. A call past the end of the
  list gets the mock's own `code` and `response`.
- A `response` of `null` is read as none stated, and `{}` is sent, not JSON
  `null`.
- Two mocks of one method are refused whenever one path is the start of the
  other, which is more than the stand-in's router overlaps: `/a` answers
  `/a/b` and not `/a/b/c`, yet `/a` with `/a/b/c` is refused too.
- A stated stand-in is held against what the build runs or adds at its host.
  A stated procedure that shares a service key with one the build adds is not
  looked for.
- A method Express has no route for, a status code that is not one, and a
  dependency that leaves out part of what names it (an event store with no
  `service`) are not refused here. They fail when the build or the stand-in
  runs.

## The order procedures deploy in

`src/deploy_order.js` is the one place that says it, for `blossm deploy
--preflight` and for a network's own deploy scripts. `KINDS` is the kinds of
procedure in the order they deploy in, and `orderProcedures(procedures, {
coreIsOwn })` puts `{ dir, config }` entries in that order, then by folder,
with whatever one calls ahead of it. Each entry is given `calls`, the
entries it needs deployed first, and `missing`, its callees that are not
among them. A kind that is not known, a call to a later kind and procedures
that call each other in a circle are refused.

## Verifying a workspace

`blossm verify [--env <env>] [--only <dir>...] [--ignore <dir>...] [--json]`
holds every procedure of the workspace to what this CLI would build and
deploy, without building anything. It exits 1 when any finding is an error,
and gives each with its file, its key and what is wrong. `--only` and
`--ignore` take folders relative to the workspace: findings are given for
the first, or everywhere, and never for the second. The whole workspace is
still read, since a procedure is held against the others.

`src/verify/index.js` is the same check as a library:
`verifyWorkspace`, `verifyManifest`, `loadProcedures`, `extractEffects` and
`SOURCE_FILES`.

- `src/verify/manifest.js` reads one `blossm.yaml`: the keys its kind reads
  (`KINDS`, the one home for them), the contracts the build enforces
  (`testing`, `env`, route protection, `events`, `keys`, the deployment
  profile and the lock), a command's payload rules, and what its test steps
  put on the wire. A command's validator, filler and normalizer are run on
  its own `testing.validate` and `testing.normalize` examples: the generated
  files of `@blossm/cli` are run as they are written, so nothing is checked
  by a second copy of them. A PostgreSQL store's `schema` and `indexes` are
  held to what the store keeps. A build runs these same checks before it
  writes anything, and says every finding together.
- `src/verify/effects.js` reads a procedure's source without running it: the
  entry files and every file beside them they import. It gives each
  `aggregateFn`, `queryAggregatesFn`, `countFn`, `readFactFn`, `streamFactFn`
  and `commandFn` call, each secret and key used through
  `@blossm/gcp-secret` and `@blossm/gcp-kms`, each emitted event, the
  handlers' keys and the `tokens` and `revoke` a command can answer with. A
  value is a string when the source states it, `undefined` when it is left
  out and `null` when it is only known as the code runs.
- `src/verify/index.js` holds the two against each other. A call whose
  domain the source states must be named by `testing.dependencies`, the
  procedure's own store or its `events`, since a deployment lets a procedure
  reach only those. A call's service or network that is only known as the
  code runs is not held to one. A secret needs
  `{ ring: secrets-bucket, name, use: decrypt }` under `keys`, and a key its
  ring, name and use.

What is only known as the code runs is never a finding. A procedure's own
`validate.js`, `fill.js` or `normalize.js` that imports a package not
installed where the check runs is a warning, and its examples are left
unchecked.
