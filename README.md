### 🌸  Blossm   
###### Written for NodeJS

### Blossm is an Event Sourcing CQRS orchestrator, that includes an interace for setting up multi-project interoperability through a shared core layer that handles core components like sessions, accounts, permissions, roles, delivering updated data to subscribers, and more.

#### With Blossm you can architect, fully-test, and deploy just about any peice of software functionality using small javascript functions and YAML configs, in a way that keeps each historical state of your app entirely queriable and auditable, and with the opportunity to interoperate with independently developed networks through a shared core layer. It's also cheap to run, scales reliably and automatically, and is easy to test, maintain, and iterate from.

#### The project aspires to make sure the data produced in Blossm systems can be owned and delegated entirely by the users and groups that produced it, giving Blossm network operators no data aggregation and manipulation advantages over its constituent projects, or even the public.

#### The project also aspires to interoperate with the Ethereum blockchain to provide an application experience layer that can interact with Contracts and respond to events, while providing a function execution and event storage layer for trivial intraday application events that don't need to be on-chain in real time.

### Contents:
1. [Install](#install)
2. [Overview](#overview)
3. [Core layer](#core-layer)
4. [Setup CLI](#setup-cli)
5. [Setup deployment infrastructure](#setup-deployment-infrastructure)
6. [New developer onboarding](#new-developer-onboarding)
7. [TODO](#todo)

---

# Install 

```javascript
npm install -g @blossm/cli
blossm init my-network --network example.test --kind core --project example-network-development --region us-east1 --environment-prefix development.
```

# Overview

CQRS is an Event Sourcing software architecture pattern where the write and read responsibilites are organized around seperate data stores. 
The write side takes a request, performs a routine, and optionally logs some events with metadata to a store, thus modifying the state of the app forever — the event stores are meant to be immutable.
The read side listens for logged events and uses their payload to write to any number of denormalized view stores to be effeciently queried. All view stores can be destroyed and recreated at any time based on the event log.

For all of its goodness, the tradeoff of CQRS is that it requires a solid understanding of each component - there are several moving parts that must be choreographed. Blossm tries to take as much of this off your hands as possible while giving you total flexibility at the application layer, but getting up and running for the first time and feeling comfortable weilding all the tools is going to take motivation on your part. Each Event Sourcing implementation may be slightly different, but many share common design gotchas and pitfalls. If you're less familiar with the pattern, I'd recommend meandering through some content. Here are some well-articulated videos and papers by some incredible folks around the topic, all of which inspired the choices that were made when developing Blossm in some way or another:

* **Martin Fowler**
  * https://www.youtube.com/watch?v=STKCRSUsyP0&t=206s
  * https://martinfowler.com/bliki/StranglerFigApplication.html
* **Greg Young**
  * https://www.youtube.com/watch?v=LDW0QWie21s
* **David Schmitz** 
  * https://www.youtube.com/watch?v=GzrZworHpIk&t=1612s
* **Carson Farmer** and the folks at Textile
  * https://docsend.com/view/gu3ywqi

*Thank you for all the work you've done and continue to do.* **🍻**

Blossm uses 8 types of procedures, all of which can be run as lambda functions on GCP Cloud Run, configured entirely with `blossm.yaml` files, and deployed with a CLI tool:

On the write side:

* `event-store` 
  Deployed to log events with a shared schema. Events that share a `root` refer to the same entity, and can be aggregated to determine the state of that entity at any point in time. `event-stores` connect to a Collection in a MongoDB Atlas instance. 


* `command`
  Deployed to do a single-purpose job on-demand which has the oportunity to log events throughout it's execution. Commands can call other commands and easily interact with other Blossm procedures. They can also include any other NPM dependency that you want.


* `fact`
  Deployed to deliver some specic information about the state of the app.


* `command-gateway` 
  Deployed to permit external access to a set of `commands` under specified conditions.


* `fact-gateway` 
  Deployed to permit external access to a set of `facts` under specified conditions.


On the read side:

* `view-store` 
  Deployed to store denormalized data that is intended to be queried. `view-stores` connect to a Collection in a MongoDB Atlas.
  

* `projection`
  Deployed to listen for Events and map their data to a `view-store`. If the projection is changed, it can be replayed on-demand using a CLI, which will update the `view-stores` with the most recent mapping.


* `view-gateway` 
  Deployed to permit external access to a set of `view-stores` under specified conditions.


### How ideas are organized within Blossm

Once the purpose of each of the above procedures makes some sense to you, the big question becomes how to use them to solve your application's needs.

Blossm works off of the event sourcing pattern, meaning the state of the app is determined entirely by the chronological aggregation of immutable events that are logged. Events that affect the same *thing* can overwrite previous states of that *thing*. In Blossm, the `root` of an event (a UUID) refers to the *thing* that it affects. When you add all events that have happened to a specic `root` over each other, the result is called the `aggregate root`, which represents the current state of that *thing*.  

For example, if 3 events have been logged into an `event-store`: 

```javascript
{
  headers: {
    root: "123",
    action: "paint"
    created: "<last week>",
    number: 1
  }
  payload: {
    frameColor: "pink",
    handlebarColor: "yellow",
  }
}
{
  headers: {
    root: "123",
    action: "paint"
    created: "<yesterday>",
    number: 2,
  }
  payload: {
    frameColor: "orange",
  }
}
{
  headers: {
    root: "123",
    action: "add-basket"
    created: "<today>",
    number: 3,
  }
  payload: {
    basketLocation: "front",
  }
}
```

The aggregate root, which is the current state of the thing described by `123` would be:

```javascript
{
  headers: {
    root: "123",
    lastEventNumber: 3,
  }
  payload: {
    bodyColor: "orange",
    handlebarColor: "yellow",
    basketLocation: "front",
  }
}
```

With this bit of concrete information in mind, here's an effective way to organize your procedures to get the most out of events:

#### Write-side organization

* `domain` 

  You can think of a `domain` as a labeled category of like *things*, where similar operations can be done to an instance of a particular thing. In the example above, you can imagine these particular set of events with actions "paint" and "add-basket" belonging to a "bicycle" `domain`. 

  Each `domain` has one `event-store` that stores similar events of various `roots`, and can have one `command-gateway` to allow external access to it's `commands`. 


* `service` 

  You can think of a `service` as a labeled category of `domains` that tend to be interdependant. In the example above, you can imagine the "bicycle" `domain` belonging to a "shop" `service`, which may also contain "helmet" and "lights" as other `domains`. 

  Each `service` is made up of any number of interdependant `domains`, meaning any `commands` from within a `service` can freely log events to any of it's `event-stores`. `services` can also depend on functionality from other `services` unidirectionally.


* `network` 

  You can think of the `network` as the top level container of your application. In the example above, you can imagine the "shop" `service` belonging to the "bicyclecity.com" `network`, which may also contain a "staff" `service` that manages functionality and events relating to hiring and scheduling. 
  
  Each `network` is made up of any number of `services` whose `commands` can call each other directly without a gateway. The network can have up to 4 environments: `development`, `staging`, `sandbox`, and `production`.

Here's a visual metaphor:

![alt text](/imgs/write-layers.png "Write organizational layers")

`command-gateways` are addressed by `c.<domain>.<service>.<network>`, so in the example diagram above the commands would be accessible at:

* `c.video.content.youtube.com/upload`
* `c.video.content.youtube.com/change-visibility`
* `c.video.content.youtube.com/finish-viewing`
* etc.

`fact-gateways` are addressed by `f.<domain>.<service>.<network>`

Non-`production` gateways are addressed with a network prefix of `.dev | .stg | .snd`.


#### Read-side organization

Read-side functionality is organized around permissions. Blossm read-side procedures can be organized and easily configured to behave according to very specific intents, such as: only certain accounts should have access to these views, or only certain groups of accounts have access to these views, or: everyone who is authenticated should have access to these views, or the most broad: everyone on the internet should have access to these views.

* `context` 

  Blossm manages permissions most broadly through `contexts`. Without going into the specifics of how permissions work, note that requests are made to `view-gateways` with a cookie containing a JWT token with information about the `contexts` that are accessible by this token. `view-stores` can be placed in a `context` if it can only be accessed by tokens that have that `context` specified.

  For example, let's say you're building a task manager application for a team. Let's say there is a "team" `domain`, and that the `root` of your team is "q1w2e3r4t5y6". Since your account is associated with this team, your session token will have a `context` in it like so:

```javascript
{
  context: {
    team: {
      root: "789",
      service: "your-team-service",
      network: "your-team.network"
    },
    //... there'll be other things in the context.
  }
}
```

Each time you make a request, the Blossm procedures know that you have access to this specific team, and can prevent access at the gateway level if the requesting token is lacking permissions. 

If calling a `view-store` within the "team" context, you'll only be able to access data that was created from the team with `root` "q1w2e3r4t5y6".

The basic use cases of Blossm don't require the knowledge to weild `contexts` in custom ways. 

![alt text](/imgs/read-layers.png "Read organizational layers")

In the example diagram above, the `home-feed` and `search-feed` stores are accessible by any token, and the `history` and `profile` stores are only accessible to a token containing an `account` context.

`view-gateways` are addressed by `v(.<context>)?.<network>`, so in the above examples the views would be accessible at:

* `v.youtube.com/home-feed`
* `v.youtube.com/search-feed`
* `v.account.youtube.com/history`
* `v.account.youtube.com/profile`

Again, non-`production` gateways are addressed with a network prefix of `.dev | .stg | .snd`.

---

# Core layer 

Blossm applications must be built around an implementation of the Blossm core layer, which manages all of the basic stuff that applications need such as accounts, sessions, token issuance, permissions, roles, authentication, and publishing updated views to connected clients. Any application built around the same Blossm core layer can seamlessly interoperate.

There are a few non-required traits of a Blossm core layer that are strongly encouraged:

* A Blossm core layer is encouraged to not collect any personal information to associate with accounts. It is encouraged that accounts be created, verified, and managed through email addresses or Ethereum addresses (or ENS) only.

* A Blossm core layer is encouraged to keep regular snapshots of it's data on an open file system, like FileCoin, for public auditability.

* A Blossm core layer is encouraged to associate wallets to accounts that can be used by any application built around it for sending / receiving payments on Ethereum. Fiat is encouraged, but often requires KYC which is at odds the first bullet. Find a balance and push for progress when it comes to open value transfer.

There aren't yet documented guidelines on how to implement your own Blossm core layer, but there is one implementation currently in Beta done by the Blossm team over at `sustainers.network`. It can be found here: <https://github.com/sustainers-network/blossm>. Reach out if you want to implement a core layer, or help out with the one at sustainers.network. 

It's worth nothing that Blossm core layers are set up just like any other Blossm network, and it's also possible to implement a core layer that's private to your network if interoperability isn't important to you and or you want to implement custom core componentry. 

---

# Setup CLI 

Here's how to set up your Blossm workflow.

If you already use Node, the only thing you'll have to install is the Blossm CLI tool which makes it easy to spin up procedures, run tests, deploy to any environment, replay events over projections, and manage various other details of your application:

```javascript
npm install -g @blossm/cli
```

Then initialize a Blossm project. Say what the network is, whether it is its own core or is built around another's, the Google Cloud project and region of the environment you are starting with, and what comes before the network in that environment's hostnames:

```
blossm init my-network --network example.test --kind core --project example-network-development --region us-east1 --environment-prefix development.
```

A network built around another network's core is a `satellite`, and names that core and the Artifact Registry path its images are pulled from:

```
blossm init my-network --network satellite.test --kind satellite --project example-satellite-development --region us-east1 --environment-prefix development. --core-network core.test --core-registry us-east1-docker.pkg.dev/example-core-development/blossm
```

`--environment-prefix` is always said, since it is in every address the network is reached at: `development.` puts the environment at `development.example.test`, and `""` puts it at `example.test` itself, as production usually is. A satellite uses the prefix its core does. `--env` picks the environment, and is `development` unless you say otherwise.

Nothing is asked of Google Cloud: init only writes files, and the project does not have to exist yet. Everything you give it is checked first, and so are the names it makes from them, such as the DNS zone. If anything is not a name Google Cloud or DNS would take, init says which, writes nothing and leaves a folder that is already there as it was.

The provided `config.yaml` is where you'll specify the configurations of your app, the `services` folder is where you'll write your write-side procedures, and the `views` folder is where you'll write your read-side procedures. A satellite also gets `services/base`, the gateways that send its sessions and challenge answers on to its core, and a projection that fills the starter's view. A core's projection pushes each update through the core's own services, which the starter does not hold, so a core starts without one: add it with `blossm projection init` once those services are in your workspace.

The session gateway's routes ask of a caller what the core's do. `save` asks for a valid access token, so the build of that gateway tests it with a token made by the core's own session services. It pulls those from the core's registry, which is why your build identity is given leave to read it: by the core's owner, or by `blossm project setup` when you name the core's project, as [A network built around another's core](#a-network-built-around-anothers-core) says.

The `config.yaml` init writes is for one environment and one way of running it:

* Builds run as the project's `blossm-build` identity, named under `buildServiceAccounts`.
* Each procedure runs as an identity of its own, named under `runtimeServiceAccounts` in its `blossm.yaml`. **config.yaml** names none for them to share, and a procedure's first deployment makes its identity. The name is made from where the procedure is in the workspace, as `bird-chirp-811f26` for `services/animals/domains/bird/commands/chirp`, and every `blossm <procedure> init` writes one for each environment **config.yaml** names a project for. A deployment is refused for a procedure that names none, and for a **config.yaml** that still names one under `vendors.cloud.gcp.runtimeServiceAccounts`.
* Images are kept in the project's Artifact Registry repository, `blossm`.
* Events and views are kept in PostgreSQL, each in a database of its own with its own login and password secret.
* No service is on a VPC network, and there is no cache: init writes no `projectSetup.<env>.serviceNetworking`. A **config.yaml** that names `vendors.cloud.gcp.vpcConnectors` or `vendors.cache`, whatever either says, is refused.

Three things init cannot know are left empty for you to fill in:

* `vendors.cloud.gcp.computeUrlIds`, the project's number. `blossm project setup` writes it once the project is made, or you can.
* `vendors.cloud.gcp.projectSetup`, what the project is to be made with: under `cloudSql`, the `cpu`, `memory`, `availability`, `storageSize` and `backupStartTime` of its database instance. `blossm project setup` makes the instance only once all five are chosen, and `blossm project check` compares the instance with them. What the project is under and the account that pays for it are not written here or anywhere in **config.yaml**: you give them to `blossm project check` and `blossm project setup` when you run them, and a `projectSetup` that holds either is refused.
* For a satellite, `dependencies.<core>.keys.<env>.root`, the root of the key its core gives it when it registers the network. The secret that comes with it is stored with `blossm secret create` under the `secretName` beside it.

The first version of a new password secret is `1`, which is what each store's `passwordSecret.version` is pinned to.

Once you're ready to write procedures and have made sense of how the files are organized, here's how to init each of them:

```javascript
// write side:
blossm event-store init
blossm command init
blossm fact init
blossm command-gateway init
blossm fact-gateway init

// read side:
blossm view-store init
blossm projection init
blossm view-gateway init
```

Each procedure is a small directory made up of a `blossm.yaml` file where it's configured, and a few other files where the necessary peices of functionality can be coded. Here's some info about the file contents of each type of procedure:

The `testing` block of a `blossm.yaml` holds only what the build of that kind of procedure runs. Anything else stops the build and names the member, so a test can't be written that nothing runs. [What `testing` may hold](packages/cli/utils/merge_cli_template/README.md#what-testing-may-hold) lists the members of each kind.

On the write side:

* `event-store`
  * `blossm.yaml` - Specify what the `domain` and `service` of this event store are, list the event actions that can be handled, define the schema of a valid event that should be accepted and stored, and write some example events for the unit tests and integration tests to check against that must pass before deployment is possible. Every example is applied, in order, and its `result` (or its `payload`, when it states none) is what the aggregate's state must then hold.
  * `handlers.js` - Write instructions for how to transform the state of an aggregate for each event actions. 

* `command`
  * `blossm.yaml` - Specify what the `domain` and `service` of this command are, define the schema of a valid payload that should be accepted, and write some example payloads for the unit tests and integration tests to check against that must pass before deployment is possible. A step can state the `response`, `tokens` and `revoke` it expects.
  * `main.js` - Write a function that runs when the command is called that does a specific routine. Blossm provides tools to make it easy to call other commands, read from the state of the app, conditionally log new `events`, and return some data to the command issuer from within this function.
  * `normalize.js` - Specify how a valid payload should be cleaned/formatted before its given to `main.js`.
  * `deps.js` - Export external dependencies that can be used in `main.js` and easily mocked out in tests.

* `fact`
  * `blossm.yaml` - Specify what the `domain` and `service` of this fact are, define the schema of a valid payload that should be accepted, and write some example queries for the unit tests and integration tests to check against that must pass before deployment is possible.
  * `main.js` - Write a function that runs when the fact is called that reads from the state of the app or from anywhere else on the internet to produces some formatted data to return the requester.

* `command-gateway`
  * `blossm.yaml` - Specify what the `domain` and `service` of this command-gateway are, list the commands that it exposes, and define the conditions that must be met for a requester to issue each command. 

* `fact-gateway`
  * `blossm.yaml` - Specify what the `domain` and `service` of this fact-gateway are, list the commands that it exposes, and define the conditions that must be met for a requester to get each fact. 

On the read side:

* `view-store`
  * `blossm.yaml` - Specify what the `context` of this view store is, define the schema of a valid view that should be accepted and stored, list the indexes that the store can be queried and sorted by, and write some example queries for the unit tests and integration tests to check against that must pass before deployment is possible.
  * `format.js` - Optionally write a function that each view is passed through on its way to the requester, letting you store raw data that's easy to query and manipulate, while returning a richer determanistically transformed version of that data.

* `projection`
  * `blossm.yaml` - Specify which `view-store` event data gets mapped to, list the event actions that are listened for, and write some example events for the unit tests and integration tests to check against that must pass before deployment is possible.
  * `handlers.js` - Write instructions for how to map aggregate state into views for each state change is listened for. 

* `view-gateway`
  * `blossm.yaml` - Specify what the `context` of this view-gateway fateway, list the view stores that it exposes, and define the conditions that must be met for a requester to query each store. 


Once you're ready to run unit tests locally:

```javascript
blossm test
```

Once you're ready to run unit tests and integration tests remotely:

```javascript
blossm deploy --dry-run 
```

A dry run is test-only: it builds the service, runs the tests in Cloud Build and deploys nothing. If an integration suite fails, the build still prints the container logs and then finishes as failed, so the command exits with an error.

And finally once you're ready to deploy after running unit and integration tests remotely:

```javascript
blossm deploy 
```

You can always replay a projection with:

```javascript
blossm replay 
```

---

# Setup deployment infrastructure 

Make sure you've setup your CLI (previous section) before taking this on.

The steps under [Compute](#compute) and [Databases](#databases) were written before `blossm init` wrote the configuration described above, and still describe the older ways of running a project where they differ: the default Cloud Build account, one runtime identity shared by every service, and MongoDB. For a workspace `blossm init` wrote, what a project has to hold is what the check below reports, row by row.

To see whether a project is ready for a procedure's first deployment, run this from your workspace:

```
blossm project check -e development --for services/animals/domains/bird/event_store --account you@example.com
```

To have it compare what the project is under and the account that pays for it as well, give it either or both, from shell variables so that neither is typed into the command or kept in your history:

```
read "PROJECT_PARENT?Parent (organizations/<id> or folders/<id>): "
read "BILLING_ACCOUNT?Billing account id: "
blossm project check -e development --for services/animals/domains/bird/event_store --account you@example.com --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT"
```

`--parent` is `organizations/<id>` or `folders/<id>`, and `--billing-account` is the account's id alone. Neither is read from **config.yaml**, from the environment or from any file, neither is handed to `gcloud`, and neither is printed.

It reads the project your **config.yaml** names for the environment and changes nothing. It reads no secret, and refuses a project that **config.yaml** does not name. It checks for the procedure you name and for every procedure its deployment calls, and theirs, and prints one row per thing those deployments rely on:

| Status | Meaning |
| --- | --- |
| `READY` | The expected state is there. |
| `MISSING` | A read, **config.yaml** or the workspace shows it is not there. A procedure that is called and is not in the workspace is one of these. |
| `DRIFT` | It is there, with a setting that conflicts. |
| `UNKNOWN` | A read was refused or incomplete, so nothing is proved. |
| `EXTERNAL` | It is yours to do or confirm, where no read reaches. |

It exits 0 when every row is `READY`, 1 when something is `MISSING` or in `DRIFT`, 2 when a read proved nothing and 3 when only `EXTERNAL` rows are left, which it calls `PROJECT READY; EXTERNAL CONFIRMATIONS REMAIN`. It exits 64 when it refused before reading anything, as for a project or a setting **config.yaml** gets wrong, or for anything no deployment does without: the registry, the build identity and each procedure's own runtime identity, and for a `vpcConnectors` or a `vendors.cache` that **config.yaml** still names, whatever either says, and 70 when it stopped on a fault of its own and proved nothing.

The project's row compares its number with `computeUrlIds.<env>`: a number that is not written yet is `MISSING`, and one that is another project's is in `DRIFT`. The parent's row says only whether the project is under the parent `--parent` gives, as `under the parent given` or `under a different parent`, and the billing account's row only whether the account linked is the one `--billing-account` gives, as `linked to the account given` or `linked to a different account`. Neither row ever says which parent or account either is. Without its flag a row is `EXTERNAL`, yours to confirm, once the read it would be compared with has been made: so a project that is otherwise ready and is given neither flag ends at exit 3. A project with no account linked is `MISSING` with or without the flag, and a read that was refused is `UNKNOWN`. A flag given twice, empty or not in its form is refused before anything is read, without the value being said back, and so is a `projectSetup` that says something it cannot mean or that holds a parent or a billing account.

One more row stays `EXTERNAL` however ready the project is: what a database login may do, which only SQL shows. The instance, each store's database, its password secret and that secret's one version are read as `blossm project setup` reads them, by the rules under [A store kept in PostgreSQL](#a-store-kept-in-postgresql): an instance is held to what keeps it safe, where a difference is `DRIFT` and a setting the answer leaves unsaid is `UNKNOWN`, and how it was made (its edition, machine, availability, disk and backup time) is compared with what **config.yaml** chooses only to tell you: a difference there is `EXTERNAL`, yours to confirm, and what **config.yaml** does not choose is not compared. The check makes no instance, so it holds none to its profile. The check reads the list of a secret's versions and never what one holds. The person deploying also holds `roles/cloudsql.viewer` and `roles/secretmanager.viewer` on the project. A service agent Google has not made yet is `EXTERNAL` before a first deployment. The CPU quota row holds the most CPU every service checked for can count, `cpu` times `maxInstances` each, against the region's limit. Over the limit it is `MISSING`. Within it the row is `EXTERNAL`, because the read gives the limit and not what is already in use: confirm that what is in use leaves room.

The DNS zone, the build identity's role on it, and each key ring and key a procedure signs or verifies with are read as `blossm project setup` reads them, by the rules under [A zone and the keys procedures sign with](#a-zone-and-the-keys-procedures-sign-with), and a **config.yaml** or a `keys` entry setup refuses is refused by the check as well, before anything is read. A key a procedure encrypts or decrypts with is compared with what a deployment's own step makes, and is the deployment's to make.

The identities, the buckets, the key ring and what the build identity and the person deploying hold on each are read as `blossm project setup` reads them, and what holds setup back is `DRIFT` here too: an identity that is disabled or another project's, a bucket that is not this project's by its number, not in the region or not closed to the public, a policy among them with `allUsers` or `allAuthenticatedUsers` in it, and the build identity holding a role there or on the project that is not its own. The build identity's `roles/storage.objectViewer` on the secrets and roles buckets is deployment-owned optional state: setup never grants or removes it, its absence is not `MISSING`, its presence is not `DRIFT`, and every other unlisted build role remains `DRIFT`. A generated build gives that read to itself and to a procedure's runtime identity, under a condition or not, so a project that has been deployed to holds it and one that has not does not. The policy of a thing that is not there is not read, and what would be held on it is `MISSING`. Where the read of the project's APIs shows the IAM, Cloud Storage or Cloud KMS API off, nothing of that API is read: its identities, buckets or key ring are `MISSING` as `not read: <api> is not enabled`, and what would be held on them is `MISSING` too, as setup has it. Where that read was refused, the check reads them all the same. A bucket is read with `--raw`, as the Cloud Storage API has it, and one whose answer does not say which project it is in is `UNKNOWN`, never `DRIFT`. The person deploying also holds `roles/storage.bucketViewer` on the project. A command the check suggests you run to see why a read failed shows `<address>` wherever an address goes, as an argument or inside a flag.

The check needs the Cloud Quotas API, `cloudquotas.googleapis.com`, enabled on the project with the others, and the account that deploys needs `roles/cloudquotas.viewer` on it. It reads the limit with `gcloud beta quotas info list`, so install the beta commands first. Reads of its organization policy are charged to the project, which takes `roles/serviceusage.serviceUsageConsumer`.

The check, like setup, makes its first four reads one at a time: the project's enabled APIs, then the project, its billing and its policy. The reads of the project and of its policy are charged to the project only when the first read shows both the Service Usage and Cloud Resource Manager APIs on, and then take that same role. Until then they are charged to the project `gcloud` shares among everyone, as the other two always are. A read charged to that shared project that is refused for asking too often is made once more after a minute, and is `UNKNOWN` if it is refused again. If the first read is refused with words that say the Service Usage API is off on this project, named by its id or by the number the read of the project then gives, every API is reported as not enabled. Any other refusal is `UNKNOWN`.

A row whose read was refused names the role that would let it be read, and the last line lists every such role. Without `--account` it uses the account `gcloud` is signed in as, and cannot say what the person deploying holds.

## Setting up a project's APIs, registry, identities and buckets

`blossm project setup` does the first parts of what the check asks for, and only those: it enables the baseline APIs, creates the Artifact Registry repository `blossm` and writes the project's number to **config.yaml**, and then makes the build identity, the push identity, the three buckets and the secrets key ring and gives the build identity and you the roles each holds on them. Where a store is kept in PostgreSQL it goes on to the database instance, each store's database and its password secret, as [A store kept in PostgreSQL](#a-store-kept-in-postgresql) says. Where the procedure's deployments reach a gateway it goes on to the DNS zone of the environment's domain and the build identity's role on it, and where their procedures sign or verify with a key, to each key ring and signing key they name, as [A zone and the keys procedures sign with](#a-zone-and-the-keys-procedures-sign-with) says. A load balancer, which the check also reports, is not its to make yet. The network services reach the cache over, and the cache, it makes only where **config.yaml** turns them on, as [The cache, and the network services reach it over](#the-cache-and-the-network-services-reach-it-over) says.

It has been tested against a stand-in for `gcloud` only. It has never been run against a real project, so nothing here is a record of what Google Cloud does with it. The stand-in models a project with no API on: its APIs, the project, its billing and its policy are read without being charged to it, the registry is not read until the Artifact Registry API is on, and once setup has enabled the APIs it reads the whole project again, charged to the project by then, before it goes on. Three things in that model are assumptions until someone runs it against a real project that was just made:

* The words `gcloud` prints when the Service Usage API is off. Setup and the check take a refusal to mean the project's APIs are off only when it contains `SERVICE_DISABLED`, exactly `serviceusage.googleapis.com`, and the project as a whole word: either its id, or its number as the read of the project that follows returned it. Google documents the number as what such a refusal carries. A refusal that names another service or another project, a number that read did not return, or any other wording, such as the question `gcloud` asks about an API that is not enabled, is `UNKNOWN` and nothing is changed.
* That `gcloud services enable` works on a project with the Service Usage API off.
* That reads of a project and of its policy succeed, uncharged to the project, before it has the Cloud Resource Manager API on.

A read that is refused in any other way is `UNKNOWN`, and setup changes nothing while a row is.

You make the project and link its billing account yourself. Setup makes no project, links no account and grants no role. Before you run it:

* Know what the project is under, as `organizations/<id>` or `folders/<id>`, and the id of the account that pays for it. Setup takes both as `--parent` and `--billing-account` every time it is run, to plan as to apply, and changes nothing unless the project is under that parent and paid by that account. Keep them out of **config.yaml**, which may be public: put them in shell variables, as below, so that the commands you type and keep in your history hold only the variables' names.
* Hold these roles on the project yourself, each granted to your account directly and without a condition. For the APIs and the registry: `roles/browser`, `roles/serviceusage.serviceUsageAdmin` and `roles/artifactregistry.admin`. For the identities, the buckets, the key ring and the roles given on them: `roles/browser`, `roles/artifactregistry.admin`, `roles/iam.serviceAccountAdmin`, `roles/storage.admin`, `roles/cloudkms.admin` and `roles/resourcemanager.projectIamAdmin`. A role held through a group, or under a condition, is not counted. For a store kept in PostgreSQL: `roles/browser`, `roles/cloudsql.admin`, `roles/secretmanager.admin` and `roles/resourcemanager.projectIamAdmin`. For a zone and signing keys: `roles/browser`, with `roles/dns.admin` while the zone or its policy is to change and `roles/cloudkms.admin` while a key ring or a key is. Each set is asked for only while something of its part is to change, in the rows `setup authority`, `slice 4 setup authority`, `slice 5 setup authority` and `slice 6 setup authority`. Setup neither grants nor takes away any of them: they are the project's administrator's to grant and, once every part of setup is done, to take away again. An account that is the project's Owner or Editor holds setup back, as it is `DRIFT` in the check, and whoever makes a project is its Owner: grant the roles and remove that one first.
* Leave `buildServiceAccounts.<env>`, `secretsBuckets.<env>` and `rolesBuckets.<env>` in **config.yaml** as `blossm init` wrote them. Setup makes `blossm-build`, `<project>-secrets` and `<project>-roles` and no others, and refuses a **config.yaml** that names another, without saying back what it names.

From your workspace, see what it would do:

```
read "PROJECT_PARENT?Parent (organizations/<id> or folders/<id>): "
read "BILLING_ACCOUNT?Billing account id: "
blossm project setup -e development --for services/animals/domains/bird/event_store --project example-network-development --account you@example.com --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT"
```

That is a plan, which is what you get unless you ask for more. It reads the project, prints a row for the project, its parent, its billing, its billing account, its APIs, its registry, each identity, bucket and the key ring, what the build identity and you hold on each, and what you hold to run setup, in the statuses of the check, and then lists each change it would make with the `gcloud` command it would run. No address is printed: the commands show `<selected-account>` in place of yours, and `<build-identity>` and `<push-identity>` in place of the two service accounts', so a command is not one to paste as it is. The parent and the billing account are not printed either, are in none of those commands and are never written to **config.yaml**. Nothing is changed.

To make the changes, name the project once more:

```
blossm project setup -e development --for services/animals/domains/bird/event_store --project example-network-development --account you@example.com --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT" --apply --adopt example-network-development
```

`--adopt` must be exactly the project `--project` and **config.yaml** name. There is no flag that skips it, and none that forces anything. Setup then runs, in this order and only for what is missing:

1. `gcloud services enable` with all sixteen baseline APIs in one command.
2. `gcloud artifacts repositories create blossm --repository-format=docker` in your region, only when a read has shown there is no such repository, or could not be made because the Artifact Registry API was off.
3. The project's number, written to `vendors.cloud.gcp.computeUrlIds.<env>`. Only those characters of **config.yaml** change, and a number that is already there is never written over. Where the environment has no line there yet, it is added after the last environment that has one, and no other line changes. If `computeUrlIds` has no environment on a line of its own, add `<env>:` by hand first. This is the only thing setup writes to any file.
4. `gcloud iam service-accounts create blossm-build`, then the same for `cloud-run-pubsub-invoker`.
5. `gcloud storage buckets create` for `gs://<project>_cloudbuild`, `gs://<project>-secrets` and `gs://<project>-roles`, each with `--location=<region> --uniform-bucket-level-access --public-access-prevention`.
6. `gcloud kms keyrings create secrets-bucket --location=global`.
7. One `add-iam-policy-binding` command, with `--condition=None`, for each role in the table below that its member does not hold outright: first the build identity's, then yours.

| Member | Role | On |
| --- | --- | --- |
| build identity | `roles/logging.logWriter`, `roles/run.admin`, `roles/cloudtasks.queueAdmin`, `roles/pubsub.admin`, `roles/cloudscheduler.admin`, `roles/cloudkms.admin` | the project |
| build identity | `roles/artifactregistry.writer` | the registry `blossm` |
| build identity | `roles/storage.objectViewer` | the source bucket |
| build identity | `roles/storage.admin` | the secrets bucket |
| build identity | `roles/storage.admin` | the roles bucket |
| build identity | `roles/iam.serviceAccountUser` | the push identity |
| you | `roles/cloudbuild.builds.editor`, `roles/serviceusage.serviceUsageConsumer`, `roles/logging.viewer`, `roles/iam.serviceAccountAdmin`, `roles/cloudquotas.viewer`, `roles/storage.bucketViewer` | the project |
| you | `roles/iam.serviceAccountUser` | the build identity |
| you | `roles/storage.objectAdmin` | the source bucket |
| you | `roles/storage.objectAdmin` | the secrets bucket |
| you | `roles/cloudkms.admin`, `roles/cloudkms.cryptoKeyEncrypter` | the key ring `secrets-bucket` |

Those twenty-two pairs, the build identity's `roles/dns.admin` on the DNS zone [below](#a-zone-and-the-keys-procedures-sign-with), and, for a satellite and only when you name its core's project, the build identity's `roles/artifactregistry.reader` on the core's repository, [further below](#a-network-built-around-anothers-core), are every role setup can give, and "you" is the account `--account` names, as `user:<address>`. A role is only ever added to what a policy holds, for that one member, one command at a time. Setup sets no policy whole but the DNS zone's, which is set as it was just read with the build identity added, as [below](#a-zone-and-the-keys-procedures-sign-with). It takes no member or role out of one, and gives nothing to a service agent of Google's or to a procedure's own runtime identity, neither of which it makes. A role held only under a condition, or through a group, is not counted as held: the role itself is added and what was there is left. `roles/iam.serviceAccountAdmin` is one you hold already to run this part, so it is never left to give.

After each command it reads the whole project again, and what it then finds decides what comes next. A row it cannot mend, or a read that proves nothing, stops it. A repository found there once its API is on is left as it is, shown as `already`. If a command fails, because another did the same first, a policy was changed by someone else at the same moment or `gcloud` gave no answer in time, and the read straight after shows the thing there as it is to be or the role held, setup takes it as done and goes on in the same run. A command that says it succeeded is not taken as done either until that read shows it. Otherwise it stops at the first command that fails and undoes nothing: the rows it prints last are what is there. Run it again to go on from there: nothing that is done is done again. Once everything is there a plan says `No changes.` and no longer asks for the roles setup is run with, though each of its reads still has to be allowed.

Setup changes something only for a row that is `MISSING` in a way it can mend: the number is not written, an API is off, or a repository, an identity, a bucket, the key ring or a role in the table is not there. The policy of a thing that is not there yet is not read: every role on it is taken as still to give. Everything else holds it back, and it says which rows did. It never changes a thing that is there to make it fit. These are `DRIFT`, yours to look into and put right:

* A project that is not `ACTIVE` or is under another parent, billing paid by another account, a repository that is not Docker, a number that is another project's.
* The build or the push identity disabled, or not this project's.
* A bucket that is not this project's by its number, is not in the region, does not have uniform bucket-level access or does not enforce public access prevention. A key ring that is not this project's.
* `allUsers` or `allAuthenticatedUsers` in the policy of the registry, a bucket, the key ring or either identity.
* The build identity holding, under a condition or not, any role on one of those or on the project that is not its own in the table. Two are let stand on the project because later parts of setup give them: `roles/resourcemanager.projectIamAdmin` under the one condition that holds it to granting `roles/cloudsql.client`, and the two load balancer roles where **config.yaml** names a load balancer. One is let stand on the secrets and roles buckets because a deployment gives it: the build identity's `roles/storage.objectViewer` on the secrets and roles buckets is deployment-owned optional state: setup never grants or removes it, its absence is not `MISSING`, its presence is not `DRIFT`, and every other unlisted build role remains `DRIFT`. Without its `roles/storage.admin` there the row is `MISSING` and setup gives that role alone.
* The build identity, or you, holding `roles/owner` or `roles/editor` on the project.

A service agent of Google's that is in the project's policy without its default role is `MISSING` and holds setup back, since setup grants it nothing. One that Google has not made yet is nothing to setup and has no row. A project that is not there, billing that is off and any read that was refused hold it back too.

None of this part has been run against a real project either. The stand-in it is tested against models these, each an assumption about `gcloud` until someone runs it:

* What is printed for a thing that is not there. A read is taken to show absence only when what `gcloud` prints contains `NOT_FOUND`, `not found`, `does not exist` or `404`, and nothing that reads as a refusal. The stand-in prints `NOT_FOUND: Unknown service account` for a service account, `gs://<bucket> not found: 404` for a bucket and `NOT_FOUND: KeyRing secrets-bucket not found` for a key ring. If the real words differ, the row is `UNKNOWN` and nothing is changed. A bucket name that is taken in another project is expected to be refused, not found, and so to be `UNKNOWN`.
* The shape of what `describe` prints as JSON. A service account is taken to carry `projectId`, the id of the project it is in, and `disabled` only when it is disabled. One whose answer carries no `projectId` is `UNKNOWN`, disabled or not, and setup changes nothing: only an id that is there and is another project's is `DRIFT`. A key ring is taken to carry its whole name, `projects/<project>/locations/global/keyRings/secrets-bucket`.
* That `gcloud storage buckets describe --raw --format=json` prints a bucket as the Cloud Storage API documents it, which `gcloud` says `--raw` does: `projectNumber`, the project's number as a string of digits, `location`, `iamConfiguration.uniformBucketLevelAccess.enabled` as `true` or `false`, and `iamConfiguration.publicAccessPrevention` as `enforced` or `inherited`. The location is compared with the region whatever its case, since the API's reference does not say which it is given in. The number is compared as text with the one the read of the project gave. A bucket whose answer carries no `projectNumber` is `UNKNOWN`, and setup changes nothing: only a number that is there and is another's is `DRIFT`. The form `gcloud` prints without `--raw` is not read at all.
* The shape of a policy: `bindings`, each with a `role`, `members` and, where it has one, a `condition`, for the project, the registry, a bucket, a key ring and a service account alike, and no `bindings` at all for a policy that holds none.
* That each `add-iam-policy-binding` command takes `--member`, `--role` and `--condition=None`, adds the member to the binding for that role and leaves every other binding, member and condition as it was. For buckets this is `gcloud storage buckets add-iam-policy-binding`, which the stand-in takes to accept `--condition=None` as the others do.
* That no create command can be run twice. The stand-in fails a second `service-accounts create` and `keyrings create` with `ALREADY_EXISTS` and a second `buckets create` with `409`, and setup relies on neither: it creates only what a read has shown is not there, and reads again whatever the command answered.
* That a thing is readable straight after it is made, and a role straight after it is given. If the read that follows a command does not show it yet, setup stops there with `not shown by what was read afterwards`, and running it again goes on.
* That a role cannot be given to a service account that is not there, which is why the identities are made before any role is given.
* That the roles asked of you are enough to make and read all of this, and that `roles/storage.bucketViewer` is what `gcloud builds submit` lacks with leave over a bucket's objects alone.

Every `gcloud` it runs is given `--account` and the project, one minute and no `--quiet`, so a question `gcloud` would ask stops the command instead of being answered for you. None is given any input but the two that are handed a database password, described below.

It exits 0 when there is nothing to change or everything applied and every row is `READY`, 1 when a plan has something to change, something is `MISSING` or in `DRIFT`, the question about the instance was not answered as asked, or it was told to stop while something was still to do, 2 when a read or the result of a change proved nothing, 3 when everything setup sees to is `READY` and only the database logins, which are a person's, are left, 64 when it refused before reading anything, and 70 when it stopped on a fault of its own or could not write **config.yaml**. It refuses before reading anything when a flag is missing or is not one of its own, when `--plan` and `--apply` or `--adopt` without `--apply` are given, when the project is not the one **config.yaml** names, when `--parent` or `--billing-account` is missing, given twice, empty or not in its form, when the registry in **config.yaml** is not `<region>-docker.pkg.dev/<project>/blossm`, when the build identity, the secrets bucket or the roles bucket in **config.yaml** is not the one setup makes, and for everything the check refuses.

## A store kept in PostgreSQL

Where the procedure you name, or one its deployment calls, keeps events or views in PostgreSQL, setup goes on to this part once everything above is `READY`. Like the rest, it has been tested against a stand-in for `gcloud` only: no instance has been made by it, no login has been given a password by it, and nothing has been billed.

Before it reads anything it refuses a **config.yaml** whose connection for such a store is not the one it makes: the instance `<project>:<region>:blossm-pg`, the database `blossm` with the login `blossm_runtime` and the secret `blossm-postgres-password:1` for events, and `blossm_views`, `blossm_views_runtime` and `blossm-views-postgres-password:1` for views. It does not refuse a **config.yaml** that chooses nothing under `projectSetup.<env>.cloudSql`: an instance that is there is taken as it is, and only one that is to be made needs every choice.

This is everything it can make:

| What | How |
| --- | --- |
| The instance `blossm-pg` | `gcloud sql instances create --async`: PostgreSQL 17, Enterprise edition, the machine, availability, storage and backup time **config.yaml** chooses, SSD with automatic increase, daily backups with point-in-time recovery, a public IPv4 address with the connector enforced and only encrypted connections, and deletion protection |
| A database for each store kept in PostgreSQL, `blossm` and `blossm_views` | `gcloud sql databases create` |
| A password secret for each, `blossm-postgres-password` and `blossm-views-postgres-password`, kept in the region alone and labelled `blossm-password-state=empty` | `gcloud secrets create --replication-policy=user-managed --locations=<region>` |
| Version 1 of each secret, and the same password on its login | described under [The password](#the-password) |

And every role it can give, each added for one member, one command at a time:

| To | On | Role | Condition |
| --- | --- | --- | --- |
| The build identity | each password secret | `roles/secretmanager.admin` | none |
| The build identity | the project | `roles/resourcemanager.projectIamAdmin` | `grant-cloudsql-client-only`, which holds it to granting `roles/cloudsql.client` |
| You | the project | `roles/cloudsql.viewer` | none |
| You | the project | `roles/secretmanager.viewer` | none |

It makes no database login, reads none, and grants nothing in SQL. It never patches, restarts or deletes an instance, never disables or destroys a version of a secret, and never reads what a secret holds.

### The instance is billed

A plan that would make the instance shows what it is made with and says that billing starts as soon as it is made. It names no price. Applied, it shows the same and asks you to type `CREATE blossm-pg IN <project>`, exactly. Anything else, no answer, or no terminal to ask at, and it makes nothing and exits 1. It asks once per run, and only when the instance is not there.

The instance is asked for without waiting for it. Setup then reads it every 10 seconds until it is `RUNNABLE`, for 60 minutes at most in one run, saying how long it has waited once a minute. If the hour passes it stops with `creation still in progress` and exits 1: run it again and it waits on, and never asks for the instance a second time. The hour is counted in time that has passed, however long each read takes, and the wait never outlasts it: the last sleep is cut to what is left, no read is begun once the hour is up, and a read still unanswered as it ends is given up, its `gcloud` left to stop by itself. What the wait ends on is answered as it was read and is not read again: an instance a read shows in `DRIFT`, or proves nothing of, stops the run there, and nothing after it is run.

Told to stop with Ctrl-C, setup looks after every step it completes and before each question and each change: it asks nothing, takes no step it has not begun, says `Stopped: it was told to stop, and did nothing further.` and exits 1. A command that is already running is left to finish and what it did is read. What is being made goes on being made.

### An instance that is already there

An instance named `blossm-pg` that setup did not make in this run is adopted as it is, whether or not **config.yaml** chooses anything for it. Two kinds of setting are told apart.

What every instance is held to, whoever made it. A value that is there and differs is `DRIFT`, one the answer does not say is `UNKNOWN`, and setup changes nothing either way: it is yours to put right.

* Its connection name and region are the ones **config.yaml** names.
* It is PostgreSQL 17.
* Its activation policy is `ALWAYS`: it is not stopped.
* It is not `FAILED`, `SUSPENDED` or `PENDING_DELETE`. While it is `PENDING_CREATE` or in `MAINTENANCE` it is waited for, and in any other state but `RUNNABLE` it is `UNKNOWN`.
* Its storage increases by itself, backups and point-in-time recovery are on, and deletion protection is on.
* Connector enforcement is `REQUIRED` and its encryption mode is `ENCRYPTED_ONLY`.
* It has a public IPv4 address and no authorized networks. A list of networks that is left out is none.

What is a choice of profile: the Enterprise edition, the machine, the availability, SSD, the disk's first size and the backup time. On an adopted instance a difference in any of these, or one the answer does not say, makes the row `EXTERNAL`: it says which, changes nothing, holds nothing back, and is yours to confirm. What **config.yaml** does not choose is not compared. A disk bigger than was chosen is not a difference, since it grows by itself. `EXTERNAL` never stands in for a hard setting: an instance that is unsafe is `DRIFT` however it was made.

Only an instance setup makes in this run is held to its profile strictly, where a difference is `DRIFT`. An instance that was asked for by an earlier run and is still on its way is adopted like any other.

Where there is no instance and **config.yaml** leaves any of `cpu`, `memory`, `availability`, `storageSize` or `backupStartTime` unchosen, the instance's row is `MISSING` and says which are not chosen. Setup makes nothing and exits 1 until they are.

### The logins are yours

Once the instance, the databases, the secrets and the roles are all there, setup exits 3 and prints, for each store, a block of SQL to run once while connected to that store's database as an administrator, and a query that answers one row. The block makes the login with no password, refuses to go on if a role of that name is already there, takes every privilege on that one database from `PUBLIC` and gives the login `CONNECT` and `CREATE` on it. For views it also creates the `pg_trgm` extension. That is all the SQL does and all the query proves. It does not keep the login out of any other database on the instance: PostgreSQL lets every login connect to, and make temporary tables in, each database `PUBLIC` still holds those on, `postgres` and the other store's until its own block is run among them. If the instance is to keep its databases apart, take `CONNECT` and `TEMPORARY` from `PUBLIC` on the others yourself. Setup says this where it prints the SQL, and prints the SQL only while a login is still unconfirmed. How you connect is yours to choose: setup does not connect to a database and reads nothing from one.

When each block has succeeded and each query answers `true` in every column, run setup again with `--confirm-sql-roles=blossm-pg`. That flag is your word that it is so, for that run alone: nothing records it, and nothing checks it. It is refused when it names anything but the instance, when it is given twice, and where no store is kept in PostgreSQL. Given before the database is `READY` and the instance is `READY` or adopted, the login's row is `MISSING` and nothing is done for it.

### The password

Only with `--confirm-sql-roles`, and only for a secret labelled `empty` that holds no version, setup gives the login a password, in four steps:

1. It reads the secret once more and, only if it is still `empty`, marks it `blossm-password-state=writing-v1` with `gcloud secrets update --etag=<the etag that read gave>`. Secret Manager refuses the mark if the secret has changed since.
2. It makes 32 random bytes into 64 lower case hexadecimal characters and stores them as version 1 with `gcloud secrets versions add --data-file=-`, handed to the command as its input.
3. It gives the login the same characters with `gcloud sql users set-password --prompt-for-password`, handed to the command as its input and followed by a new line, as if typed at the prompt.
4. It marks the secret `blossm-password-state=paired-v1`.

The password is never an argument of a command, never in the environment, never in a file, and is not printed, logged or put in an error. It is held in memory as bytes, never as text, and is cleared once the login has it, as soon as either command fails, before the secret is marked paired, and when the run ends. A command that was handed the password and did not take all of it, because the pipe broke or was not written to its end, has failed whatever it then says of itself. A plan shows the two commands with no password in them.

Of two runs at once, one at most stores a version. Only the run whose mark was made in the first step goes on to the second, and the other's mark is refused because the etag it read is no longer the secret's. This rests on Secret Manager's own check and on nothing shared between the runs.

A password is made once. If the run stops between the first step and the last, setup cannot tell whether the login has the password, and it does not try again:

* A secret found marked `writing-v1` that holds no version is `MISSING` and is not taken up by any run that did not mark it: nothing shows whether the run that did is still at work. If none is, label it `blossm-password-state=empty` yourself and run setup again.
* A secret marked `writing-v1` that holds version 1 is `UNKNOWN`, and nothing is done to it by any later run: whether to set the login's password from the secret by hand, or to start over with a new secret, is yours to decide.
* When either command that was handed the password fails or gives no answer, the secret is `UNKNOWN` for the rest of that run whatever is then read, and the run stops there. A later run goes by what it reads: no version, and it is as the line above; version 1, and it is `UNKNOWN` as above.
* A secret marked `paired-v1` with version 1 alone, enabled, is `READY`.
* Anything else is `DRIFT`: a version in a secret marked `empty`, `paired-v1` without version 1, a second version, version 1 disabled or destroyed, a label that is none of the three values or is not there, or a **config.yaml** that pins a version other than 1.

A secret you made by hand, or one a deployment made, carries no label and so is `DRIFT`: setup never labels it and never gives it a password. To bring it in, confirm for yourself that it holds version 1 alone, enabled, and that version 1 is the password its login has, and then label it: `gcloud secrets update <secret> --update-labels=blossm-password-state=paired-v1`. Setup then reads it as `READY`. The label is your word for the pairing: nothing reads what the secret holds.

### What is assumed about gcloud here

None of this part has been run against a real project. Field names and flags were checked against Google's public reference for the Cloud SQL Admin API, the Secret Manager API and the `gcloud` commands, and each of these stays an assumption until someone runs it:

* That `gcloud sql instances describe --format=json` prints an instance as the Cloud SQL Admin API documents it: `state`, `databaseVersion` as `POSTGRES_17`, `region`, `connectionName`, and under `settings` the `activationPolicy` as `ALWAYS`, the `tier` as `db-custom-<cpu>-<memory in MiB>`, `edition` as `ENTERPRISE`, `availabilityType` as `ZONAL` or `REGIONAL`, `dataDiskType` as `PD_SSD`, `dataDiskSizeGb` as a string of digits, `storageAutoResize`, `deletionProtectionEnabled`, `connectorEnforcement` as `REQUIRED`, `backupConfiguration.enabled`, `backupConfiguration.startTime` as `HH:MM`, `backupConfiguration.pointInTimeRecoveryEnabled`, `ipConfiguration.ipv4Enabled`, `ipConfiguration.sslMode` as `ENCRYPTED_ONLY` and `ipConfiguration.authorizedNetworks`. An instance with no `authorizedNetworks` at all is taken to have none. The fields under `backupConfiguration` and `ipConfiguration` were confirmed from a summary of the reference, not word for word. Each is taken only in the form it is documented in: a boolean that is printed as text, or a list that is not a list, is `UNKNOWN`.
* That `gcloud sql databases describe` prints the database's `name`, its `instance` and its `project` as the project's id, and `gcloud secrets describe` the secret's `name` as `projects/<project id or number>/secrets/<secret>`. An answer that is not this database's or this secret's by those is `UNKNOWN`, and so is any answer of this part that is not in the form expected.
* That a policy is printed as a record whose `bindings`, where it has any, are a list of records, each with a `role` as text, `members` as a list of text and, where it has one, a `condition` that is a record with its `expression` as text, and that a secret's `labels`, where it has any, are a record of text. The policy of each password secret, and the project's policy where the build identity's leave to grant, your two reading roles and the roles you make this part with are looked for, are taken only in that form, and so are a secret's labels: anything else is `UNKNOWN` as `the answer is not in the form expected`, never `READY`, `MISSING` or `DRIFT`. The project's own policy is held to that form for every row of every part, in the check as in setup: one that is not in it is `UNKNOWN` wherever it is read, nothing is changed and the command exits 2. Any other policy is read by the rows of the parts before this one as they read it before.
* That an instance made with `--cpu` and `--memory` is given the tier `db-custom-<cpu>-<MiB>`, with memory chosen in `GiB` counted as 1024 `MiB` each, and that `gcloud` itself refuses a pair of cpu and memory Cloud SQL does not offer. Setup does not check the pair.
* That the states are those the reference lists, and that an instance is ready for a database only when it is `RUNNABLE`.
* That `gcloud sql instances create --async` answers once the making has begun, and that a describe straight after shows the instance, as `PENDING_CREATE`. If it does not, setup stops with `not shown by what was read afterwards`, and run again it finds the instance and waits.
* That `--storage-size` takes a whole number of GB, and `--backup-start-time` a time in UTC.
* That `gcloud secrets describe` prints `replication.userManaged.replicas[].location` and `labels`, and `gcloud secrets versions list` every version, in any state, each with its `name` as `projects/<project id or number>/secrets/<secret>/versions/<number>` and its `state` as `ENABLED`, `DISABLED` or `DESTROYED`. A version named any other way, or under another secret or project, is `UNKNOWN`.
* That `gcloud secrets versions add --data-file=-` reads the whole of its input as the version, and that the first version of a secret is numbered 1.
* That `gcloud sql users set-password --prompt-for-password` reads the password from its input where there is no terminal, up to but not including the new line, asks for it once, and needs no `--host` for PostgreSQL. If it asks twice, or will not read without a terminal, the command fails, the secret is `UNKNOWN` and nothing is tried again.
* That `gcloud secrets update --update-labels` changes that one label and nothing else.
* That `gcloud secrets describe --format=json` prints the secret's `etag`, that `gcloud secrets update` takes `--etag` and fails when it is not the secret's current one, and that an etag changes whenever a label does. This could not be checked against the reference in this work and is the whole of what keeps two runs from each storing a version. If the flag is not there, `gcloud` refuses the command and no password is made. An etag is taken only as letters, digits and `+/=_-` between optional quotes, and is shown in a plan as `<etag-as-read>`.
* That `--condition=^:^title=<title>:expression=<expression>` is taken as a title and an expression set apart by the colon, so that the commas in the expression are kept, and that the binding is then read back with `condition.expression` as it was given. The binding is judged by its expression alone, since a title enforces nothing: the same expression under another title is held, and a binding of that role to the build identity with any other expression, or none, is `DRIFT`. Setup still writes the title.
* That `roles/cloudsql.viewer` lets an instance and a database be described, and `roles/secretmanager.viewer` a secret, its versions' list and its policy be read, without either letting a secret's contents be read. The pages that list each role's permissions were not confirmed.
* That `roles/cloudsql.admin`, `roles/secretmanager.admin` and `roles/resourcemanager.projectIamAdmin` are enough to make and give all of it.
* What is printed for an instance, a database or a secret that is not there, by the same rule as above: the stand-in prints `NOT_FOUND`, and words that differ leave the row `UNKNOWN` with nothing changed.
* That the SQL setup prints does what it says on Cloud SQL as its administrator. On a local PostgreSQL the block and the query were only parsed and the query run, by a login with no leave to create a role.

## A zone and the keys procedures sign with

For the procedure you name and every procedure its deployment calls, `blossm project setup` makes two more kinds of thing, and gives one more role.

Where any of those procedures is a command, fact or view gateway, it makes **one public Cloud DNS zone, with DNSSEC on**. Its name is `vendors.cloud.gcp.dnsZone` in **config.yaml**, exactly as written, and it is the zone of the environment's domain: the environment's prefix and the network, such as `development.example.test`, with one dot after it. It then gives the build identity `roles/dns.admin` **on that zone alone**, without a condition. Setup publishes no record, verifies no domain and maps none: a deployment adds its own records to the zone, and you delegate the zone at your registrar and publish its DS record yourself.

Where any of those procedures lists a key under `keys` in its **blossm.yaml** with the use `sign` or `verify`, setup makes the key ring and the key: an asymmetric signing key, purpose `ASYMMETRIC_SIGN`, algorithm `PQ_SIGN_ML_DSA_65`, in the entry's `location`, or `global` where it gives none. A key several entries name is made once, and the same ring and name in two locations are two keys. They are made in order of location, ring and name, each ring before its keys.

Setup makes nothing else for a key and gives nothing on one. These stay a deployment's own, and setup never reads, makes or judges them:

* a key a procedure uses to `encrypt` or `decrypt`, which a deployment's own step makes
* a key in the ring `secrets-bucket`, which `blossm secret create` and a deployment make
* an event store's own `<service>-blockchain` ring and its keys
* every role on a key: a deployment gives each procedure's runtime identity, and the build identity, the roles its declared use takes

**A key ring and a key can never be deleted.** So before it asks anything of the project, on every plan and every apply, there already or not, setup prints each one it is asked for:

```
Permanent KMS resources:
  ring projects/example-network-development/locations/global/keyRings/jwt
  key  projects/example-network-development/locations/global/keyRings/jwt/cryptoKeys/access purpose ASYMMETRIC_SIGN algorithm PQ_SIGN_ML_DSA_65
```

Read it before you apply. A name that is misspelled in a **blossm.yaml** becomes a ring or a key that stays in the project for good.

### What is refused before anything is read

Setup and the check both refuse these, with nothing read and nothing changed, and say where the entry is and never what it said:

* `vendors.cloud.gcp.dnsZone` missing where there is a gateway, or not a Cloud DNS zone name: 1 to 63 lower case letters, digits and dashes, starting with a letter and ending with a letter or a digit.
* A network that, after the environment's prefix, is not a domain name in lower case.
* `keys` that is not a list, or an entry that is not a `ring`, a `name` and a `use`: the ring and the name 1 to 63 letters, digits, dashes and underscores, not starting with a dash, the `location`, where there is one, a Cloud KMS location such as `us-east1`, and the use one of `sign`, `verify`, `encrypt` and `decrypt`.
* The same key, by location, ring and name, signed or verified with in one entry and encrypted or decrypted with in another. A key is of one purpose for good.
* A key that signs or verifies in the ring `secrets-bucket`.
* A key that signs or verifies in the ring a deployment makes, in `global`, for an event store among those procedures: `<the store's service>-blockchain`. Its `producer` and `private` keys, and any other there, are the deployment's.

A generated build takes a procedure's `keys` by the same rule, so `blossm deploy` refuses an entry the check and setup refuse, and nothing but a name of its kind goes into a `gcloud` command. A ring or a key whose name starts with a dash is refused by all three.

The check reports these rows in the order setup sees to them, whichever procedure declares which key and in whatever order: the zone, the role on it, and then each ring with its keys after it, by location, ring and name.

### What holds it back

A thing that is there is never changed to fit, made again or removed. These are `DRIFT`, yours to look into:

* A zone by that name that is of another domain, is private, or has DNSSEC off or in transfer.
* `allUsers` or `allAuthenticatedUsers` in the zone's policy.
* The build identity holding any role on the zone but `roles/dns.admin`, under a condition or not. What other members hold there is theirs and is not judged.
* A key ring or a key that is not this project's by its whole name, or a key whose purpose or algorithm is not the one above. A key of another kind under a name a procedure signs with stays `DRIFT`: name another key in **blossm.yaml**.

`roles/dns.admin` held by the build identity only under a condition is not held: the row is `MISSING` and the role is given outright beside it. A field an answer leaves out, such as a zone with no `dnssecConfig`, is `UNKNOWN`, never `DRIFT`, and so is an answer or a policy that is not in the form expected. A read that is refused is `UNKNOWN`. Setup changes nothing while any row is `DRIFT` or `UNKNOWN`. The policy of a zone that is not there is not read, and neither is a key of a ring that is not.

### The zone's policy is set whole

Cloud DNS has no command that adds one member to a zone's policy, so this is the one policy setup sets, and it does it once per run at most:

1. It reads the zone's policy again, straight before.
2. If the build identity holds the role by then, it sets nothing.
3. Otherwise it writes the policy as it was just read, with its `etag`, its `version`, its audit configuration, every condition and every other binding and member, and the build identity added once to the binding of `roles/dns.admin` that has no condition, or in a binding of its own where there is none.
4. That goes into a file of its own, readable by you alone (mode 0600), in a folder made for it under the system's temporary directory and never in the workspace, and is handed to `gcloud dns managed-zones set-iam-policy <zone> --policy-file=<file>`.
5. The file and its folder are removed whatever becomes of the command.

A policy read with no `etag` is not set at all. If the policy changed between the read and the write, Cloud DNS is expected to refuse it by its etag: setup does not try again in that run, reads everything once more, takes the role as given if that read shows it, and otherwise stops. Run it again to read the policy as it now is. A plan shows the command with `<mode-0600-temporary-policy>` in place of the file, and no policy, etag or member is ever printed.

### What you hold to run it

`roles/browser` on the project, with `roles/dns.admin` while the zone or its policy is to change and `roles/cloudkms.admin` while a ring or a key is, each granted to your account directly and without a condition. What you hold on the key ring `secrets-bucket` does not count. Lacking one, the row `slice 6 setup authority` is `MISSING` as `lacks <roles>` and nothing is changed. Setup grants you none of them, and they are the project's administrator's to take away once setup is done. With nothing of this part to change, they are not asked for.

### Every thing this part can make, and every role it can give

| What | Command |
| --- | --- |
| the zone | `gcloud dns managed-zones create <zone> --dns-name=<domain>. --visibility=public --dnssec-state=on` |
| a key ring | `gcloud kms keyrings create <ring> --location=<location>` |
| a signing key | `gcloud kms keys create <key> --keyring=<ring> --location=<location> --purpose=asymmetric-signing --default-algorithm=pq-sign-ml-dsa-65` |

| Who | Role | On |
| --- | --- | --- |
| the build identity | `roles/dns.admin` | the DNS zone |

Each is run with `--project`, `--account` and `--format=none`. That is all of it: there is no command here that updates, deletes or replaces a zone, a record, a ring, a key or a key's version, and none that gives a role on a key, a ring or the project.

### What is assumed about gcloud here

None of this part has been run against a real project. The flags of the three create commands and of `set-iam-policy` were checked against Google's public `gcloud` reference, and each of these stays an assumption until someone runs it:

* That `gcloud dns managed-zones create` needs no `--description`, which the reference lists as optional. Setup gives none. If Cloud DNS asks for one, the command fails and nothing is made.
* That `gcloud dns managed-zones describe --format=json` prints the zone's `name`, its `dnsName` with one dot after it and in lower case, its `visibility` as `public` or `private`, and `dnssecConfig.state` as `on`, `off` or `transfer`. A zone whose answer leaves any of them out is `UNKNOWN`. If a zone made without DNSSEC carries no `dnssecConfig` at all, it reads `UNKNOWN` and not `DRIFT`.
* That `gcloud dns managed-zones get-iam-policy --format=json` prints a policy in the form the other parts take one in, with its `etag` as text, and prints an `etag` even for a policy with no binding. One with no `etag` is never set.
* That `gcloud dns managed-zones set-iam-policy --policy-file` takes a JSON file, replaces the zone's policy with it, and fails when the `etag` in the file is not the policy's current one. The reference does not say that it does. If it does not, a change someone else made between the read and the write, which are one command apart, would be lost. This is the whole of what keeps another's change from being overwritten.
* That `gcloud kms keyrings describe` and `gcloud kms keys describe` print the whole `name`, as `projects/<project id>/locations/<location>/keyRings/<ring>` and that with `/cryptoKeys/<key>` after it, with the project's id and not its number, and that a key's answer carries `purpose` as `ASYMMETRIC_SIGN` and `versionTemplate.algorithm` as `PQ_SIGN_ML_DSA_65`. A name under the project's number would read `DRIFT`.
* That `--default-algorithm=pq-sign-ml-dsa-65` is a value the installed `gcloud` takes with `--purpose=asymmetric-signing`. They are the flags a deployment's own key step has always used. An older `gcloud` refuses the command and no key is made.
* That creating a key makes its first version without being asked, as the reference says a key not made with `--skip-initial-version-creation` does. Setup does not read a key's versions.
* What is printed for a zone, a ring or a key that is not there, by the same rule as above. The stand-in prints `NOT_FOUND`. Words that differ leave the row `UNKNOWN` with nothing changed.
* That no create command can be run twice: the stand-in fails a second with `ALREADY_EXISTS` or `409`. Setup relies on neither: it makes only what a read has shown is not there and reads again whatever the command answered.
* That a zone, its policy, a ring and a key are readable straight after they are made. If not, setup stops with `not shown by what was read afterwards`, and run again it goes on.
* That `roles/dns.admin` on the project lets a zone be made and its policy be read and set, and `roles/cloudkms.admin` a ring and a key be made and described, and that `roles/dns.admin` on a zone alone is enough for a build to read and add that zone's records.
* That a zone's name is free. Cloud DNS zone names are the project's own, and a `dnsName` another project already serves may still be refused or given other name servers: setup reads the zone back and does not look at its name servers.

### Trying it for the first time

No real project has been made for this, and nothing below has been run. It is the procedure for whoever owns the first one, on a project the owner has approved, with the parts of setup before this one `READY` and the parent and the billing account held in shell variables as above:

1. Have the project's administrator grant your account the roles under [What you hold to run it](#what-you-hold-to-run-it).
2. Run a plan for a gateway whose procedures name the signing keys you mean to have. Expect exit 1, nothing changed, the zone's two changes and each ring and key in order, the list of permanent resources, and no address or id you gave.
3. Read that list against the workspace's `keys`, then run the same command with `--apply --adopt <project>`. Expect exit 0.
4. Run the plan again. Expect exit 0 and `No changes.`, with the list of permanent resources still printed.
5. Run `blossm project check` for the same procedure. The zone, the build identity's role on it, and each ring and key are `READY`.
6. At your registrar, or wherever the parent domain is served, publish the zone's name servers and the DS record of its key-signing key. `gcloud dns managed-zones describe` prints the name servers, and Google documents this for the DS record: `gcloud dns dns-keys list --zone=<zone> --filter='type=keySigning' --format='value(ds_record())' --project=<project> --account=<you>`.
7. For a domain mapped straight to Cloud Run, verify the domain for your account and add the build identity as an owner in Search Console.
8. Run the check once more, and have the roles of step 1 taken away once no later part of setup needs them.

Two rows stay yours to confirm whatever setup has done. `DNS delegation` is `EXTERNAL` before the zone is made and after, since `gcloud` cannot see a registrar. `domain verification` is `MISSING` until your account's verified domains include the domain, and `EXTERNAL` after, since the build identity's ownership shows only in Search Console. With those the only rows not `READY`, the check exits 3.

Also unproved until then: that `PQ_SIGN_ML_DSA_65` is offered in every location a workspace names, how long a new zone's DNSSEC keys take to appear, and that `--format=none` keeps `set-iam-policy` from printing the policy it set. Setup keeps nothing a `gcloud` command prints on success either way.

## A network built around another's core

A satellite's build tests its gateways against the core's own procedures, and pulls the images of those, and only those, from the repository **config.yaml** names under `core.registries.<env>`. Everything the build makes is pushed to, and deployed from, the satellite's own registry, and no generated build changes any repository's policy. So one thing is needed in the core's project: the satellite's build identity holds `roles/artifactregistry.reader` on the core's repository `blossm`.

`blossm project check` always reads that for a satellite, and reports three more rows, last:

| Row | What decides it |
| --- | --- |
| `core repository` | `gcloud artifacts repositories describe blossm --location=<core-location> --project=<core-project>`. `READY` only for an answer whose `name` is exactly `projects/<core-project>/locations/<core-location>/repositories/blossm` and whose `format` is `DOCKER`. |
| `build identity reads the core registry` | `gcloud artifacts repositories get-iam-policy blossm --location=<core-location> --project=<core-project>`, made only once the repository is `READY`. |
| `core node key` | **config.yaml** alone. Nothing is read. |

For a network that is its own core, one whose **config.yaml** has no `core` or names itself there, none of the three is reported and nothing of another project is read.

Of the core's project those two commands are all that is ever read. Whatever asks for anything else of it, another repository, a secret, a bucket, the project itself, or either command with an argument more or less, is refused by the reader before `gcloud` is run.

The repository is the core's. A satellite never makes it, changes it or mends it:

* **config.yaml** names no `core.registries.<env>`: `MISSING`, and nothing of another project is read.
* What it names is not `<region>-docker.pkg.dev/<project>/blossm`, or is a repository of the satellite's own project: `DRIFT`, and nothing is read.
* The repository is plainly not there: `MISSING`. There is nothing setup can do about it.
* The read is refused, cut short or unanswered, or its answer is not a record, leaves out `name` or `format`, or names another thing: `UNKNOWN`. An answer that is not that repository's proves nothing, so it is never `DRIFT`.
* That repository, in a format that is not `DOCKER`: `DRIFT`.

While the repository is not `READY` its policy is not read, and the second row says the same status with `not read until the core repository is READY`. Once it is read:

* A policy that is not a record, says its `bindings` as anything but a list, or says a binding in any other form than a `role` as text, `members` as a list of text and, where it has one, a `condition` with its `expression` as text: `UNKNOWN`.
* A policy that says no `bindings`, or an empty list of them: nobody holds a role there, so the row is `MISSING` as `lacks roles/artifactregistry.reader`. That is how `gcloud` prints a policy nobody has been given a role in.
* `allUsers` or `allAuthenticatedUsers` anywhere in it: `DRIFT`.
* The build identity holding any role there but `roles/artifactregistry.reader`, under a condition or not: `DRIFT`. Neither is ever mended.
* The build identity holding `roles/artifactregistry.reader` only under a condition, or not at all: `MISSING` as `lacks roles/artifactregistry.reader`. A conditional binding is left as it is and does not count.
* The build identity holding it outright: `READY`, whatever else every other member holds. The core's own build identity writes to that repository, and what it and anyone else hold there is the core's and is not judged.

### The key the core gives

`core node key` is `MISSING` while `dependencies.<core-network>.keys.<env>` in **config.yaml** does not name both a `root` and a `secretName`, and `EXTERNAL` once it does: `config names a root and encrypted-secret reference; registration and stored bytes are not read`. It is never `READY`. Registering the network with its core, proving its domain and capturing the key the core gives once are the core application's owner's workflow, in that application, and are not part of project setup. Toolbox never reads the secret, never looks for it in a bucket and never says the core's network, the root or the secret's name. A key entry that is not a record, or a `root` or `secretName` that is given and is not text, is refused before anything is read, with exit 64.

A satellite whose every other row is `READY` is reported as `PROJECT READY; EXTERNAL CONFIRMATIONS REMAIN, CORE ATTACHMENT UNPROVEN`. The check proves what the project holds. It does not prove that the network is attached to its core or that a call sent on to the core succeeds.

### Giving the build identity its role

`blossm project setup` gives that one role, and only when you name the core's project. Without `--core-project` it reads and changes nothing outside the project it is run for, and has no row for the core. To plan:

```
blossm project setup -e development --for <procedure> --project "$SATELLITE_PROJECT" --account "$OPERATOR" --parent "$PARENT" --billing-account "$BILLING_ACCOUNT" --core-project "$CORE_PROJECT" --plan
```

To apply, the core's project is named a third time: by **config.yaml**'s core registry, by `--core-project` and by `--adopt-core`:

```
blossm project setup -e development --for <procedure> --project "$SATELLITE_PROJECT" --account "$OPERATOR" --parent "$PARENT" --billing-account "$BILLING_ACCOUNT" --core-project "$CORE_PROJECT" --apply --adopt "$SATELLITE_PROJECT" --adopt-core "$CORE_PROJECT"
```

Neither flag is read from **config.yaml**, an environment variable or a file, and neither is said back. These are refused with exit 64 and nothing read: either flag given twice or not a project id, `--adopt-core` with a plan or without `--core-project`, an apply with `--core-project` and no `--adopt-core` that matches it exactly, a `--core-project` that is not the project of `core.registries.<env>` or is the project setup is run for, a core registry setup could not read as one, and `--core-project` for a network that is its own core.

The plan shows the one change with nothing of the core in it:

```
gcloud artifacts repositories add-iam-policy-binding blossm --location=<core-location> --project=<core-project> --member=<satellite-build-member> --role=roles/artifactregistry.reader --condition=None --account=<selected-account> --format=none
```

It is the last change setup makes, after everything of the satellite's own project, the build identity among it. Setup only adds: it sets no policy of the core's whole, removes nothing from one, and makes no repository there. After the command it reads everything again, and the role counts as given only when the policy then shows it, whatever the command answered. If it does not, setup stops and does not try again.

| Purpose | Member | Role | On | Condition |
| --- | --- | --- | --- | --- |
| the satellite's build pulls the core's images | the satellite project's `blossm-build` service account | `roles/artifactregistry.reader` | the core project's repository `blossm` | none |
| you run this part of setup | your account, as `--account` names it | `roles/artifactregistry.admin` | that same repository | none |

The second is yours to be given by the core's owner, on the repository itself, for as long as this takes, and theirs to take away afterwards. Setup never grants it. It is asked for only while the first is to be given, and counted only where the repository's own policy binds your account to it directly and without a condition: held on the core's project, through a group, as `roles/artifactregistry.repoAdmin`, as Owner or as Editor, it is not seen there and does not count. Lacking it, the row `slice 8 setup authority` is `MISSING` as `lacks roles/artifactregistry.admin on the core repository`, nothing at all is changed, and setup exits 1. A policy that could not be read, or is not one, is `UNKNOWN`, and setup exits 2 with nothing changed.

### What is assumed about gcloud here

None of this part has been run against a real project, and **no satellite has yet been accepted against two real projects**: everything above is proved against a stand-in for `gcloud` only. Each of these stays an assumption until someone runs it:

* That `gcloud artifacts repositories describe --format=json` prints the repository's whole `name` under the project's id, and its `format` as `DOCKER`. A name under the project's number would read `UNKNOWN`.
* That `gcloud artifacts repositories get-iam-policy --format=json` prints `bindings` whenever the policy holds one, and leaves them out for a repository with no binding at all. Such a repository reads `MISSING`, and `slice 8 setup authority` is `MISSING` with it, since you hold nothing there either: nothing is changed and setup exits 1 until the core's owner gives you the role.
* That `roles/artifactregistry.admin` held on a repository alone lets its policy be read and added to.
* That `add-iam-policy-binding` takes `--condition=None` and `--format=none` here, adds to what is there and leaves every other binding as it was.
* That the role, once given, reaches Cloud Build, and that a build running as the satellite's build identity can pull an image from another project's repository with it.
* That the core's repository holds the images a generated build asks for, under the names it asks for them by.

A first acceptance needs one real core and one real satellite: the role given by setup, a generated build that pulls a core dependency, the core application's own registration of the network, a forwarding gateway deployed, and a call that reaches the core through it. Until then the honest verdict is the one the check prints: `CORE ATTACHMENT UNPROVEN`.

## The cache, and the network services reach it over

Six kinds of procedure keep a connection token or a principal's permissions in a cache: `command`, `fact`, `projection`, `command-gateway`, `fact-gateway` and `view-gateway`. With nothing said, each instance keeps its own in memory. To have them share one in Redis, say so in **config.yaml**, under the environment's `projectSetup`:

```yaml
vendors:
  cloud:
    gcp:
      projectSetup:
        development:
          serviceNetworking:
            redis: true
            fixedEgress: false
```

The block holds exactly these two switches, each `true` or `false`, or is left out. Left out, nothing here exists: no row, no read, no role and no action, and `blossm init` writes none. Each switch works alone or with the other, turned on in either order; `fixedEgress` is described under [Fixed outbound](#fixed-outbound). With either on, setup makes the network `blossm-services` and its subnet once, and both share them.

### What setup makes

With `redis: true`, `blossm project setup` plans every step at once and makes them in this order, reading the project again after each:

1. The APIs `compute`, `redis` and `servicenetworking`, and the roles you need to read what follows: `roles/compute.networkViewer`, `roles/redis.viewer`, `roles/secretmanager.viewer` and `roles/servicenetworking.viewer`.
2. The network `blossm-services`, in custom mode, and its subnet `blossm-services` in the region, with Private Google Access.
3. The range `blossm-private-services`, a `/24` Google chooses, and the private services connection over it.
4. Two egress rules for the tag `blossm-redis`: `blossm-redis-egress` allows TCP 6378 to that range, and `blossm-private-egress-deny` denies every other private destination. Both apply only to a tagged service. An untagged service on the same subnet, which fixed outbound puts there, is not kept from the range by any rule: what keeps it from Redis is Redis's AUTH and TLS, and that only the six kinds' runtime identities can read the two secrets. The rules are not network isolation.
5. The secrets `blossm-redis-connection` and `blossm-redis-auth`, and `roles/secretmanager.admin` on each for the build identity.
6. The instance `blossm-cache`: Redis 7.2, Basic tier, 1 GiB, AUTH and TLS required, no persistence.
7. Version 1 of each secret, once the instance is ready: where it is and what verifies it, and its AUTH string. A secret is given a version only if it has never held one. One whose version 1 was destroyed is in `DRIFT` before the instance is made, since its next version would be 2, which nothing is bound to: delete the secret by hand, and setup makes it again.

The subnet's range is yours to choose, and is given only on the run that makes the subnet:

```
blossm project setup -e development --for <procedure> --project "$PROJECT" --account "$OPERATOR" --parent "$PARENT" --billing-account "$BILLING_ACCOUNT" --apply --adopt "$PROJECT" --service-subnet-range "$RANGE"
```

It must be a private range of `/26` or larger that nothing in the project uses: setup reads every subnet and reserved range first, and makes no subnet over one that overlaps. The same list is read every time after: a service subnet or a private services range that overlaps any other range in the project, primary, secondary or set apart for a service, is in `DRIFT`. The range is never printed or written anywhere. The instance is billed from the moment it is made, so setup shows what it would make and makes it only once you type `CREATE blossm-cache IN <project>` at a terminal.

Setup never deletes, updates, forces or replaces anything, and never reads what a secret holds. A thing that is there and is not as it would have made it is in `DRIFT`, and nothing is changed until you have dealt with it. A run that is interrupted is run again: it makes only what is left. What the two secrets hold is `EXTERNAL` in every later run, since only a service that connects with them shows they are right. No address, range, certificate, AUTH string or member appears in a row, a plan, a log or an error.

### What a deployment does

Before a deployment changes anything, with `redis: true` it reads the same rows, and refuses with the row that is not ready and `Run blossm project setup --apply`. With the switch on a deployment that names no account is refused: `blossm command deploy -e development --account "$OPERATOR"`. The account `--account` names is who the whole deployment is done as: what is read, the runtime identity it describes, makes and grants on, and the build it submits. One deployment never reads as one account and changes as another. A build that only tests reads nothing.

Each of the six kinds is then deployed onto `blossm-services` with `--vpc-egress=private-ranges-only` and the tag `blossm-redis`, its runtime identity is given `roles/secretmanager.secretAccessor` on the two secrets alone, and the two are bound as `REDIS_CONNECTION` and `REDIS_PASSWORD`, each at version 1. A procedure that names a network of its own under `vpcEgress` in its **blossm.yaml** always keeps that network, and is never attached to the cache. No procedure may set `REDIS_CONNECTION`, `REDIS_PASSWORD`, `REDIS_HOST` or `REDIS_PORT` under `env` or `devEnv`.

A service is in one of three states, and the block being there is what tells the last two apart:

* **Attached**: the block is there, the switch is on, its kind is one of the six and it names no network of its own. It is deployed as above.
* **Detached**: the block is there and the service is not attached, because the switch is off, its kind does not use the cache or it names a network of its own. It is deployed with both variables unbound by name (`--remove-secrets`), and any other binding it has is left.
* **Neither**: the block is left out. A deployment says nothing of the cache at all, and unbinds nothing.

No build takes `roles/secretmanager.secretAccessor` back from a runtime identity. An older revision may still be serving as that identity, and would fail the next time it read a secret. Instead, for every detached procedure it is run for, `blossm project check` reads the two secrets' policies and reports a row `access of <procedure> to Redis secret <secret>`: `EXTERNAL` while that procedure's runtime identity still holds the role outright, and `READY` once it does not or the secret is gone. The row holds nothing else back, and names the procedure by where it is, never the identity.

Because the role is given to a runtime identity, no two procedures of a workspace may name the same one for an environment. `blossm project check`, `blossm project setup` and every deployment refuse a workspace where two do, before anything is read or built, naming the two procedures by where they are.

### Turning it off

Setup removes nothing, and neither does a deployment beyond unbinding the two variables. Turning the cache off is yours to do, as one account from start to finish: the account you name with `--account` in every command below, written `<YOUR_ACCOUNT>`, in the project `<PROJECT_ID>`. Every `gcloud` and every `blossm` command here names it, so nothing is read as one account and removed as another.

That account already holds what `blossm project check` reads with: `roles/compute.networkViewer`, `roles/redis.viewer` and `roles/secretmanager.viewer`. The steps below need three roles more, which neither setup nor a deployment asks for and which nothing here grants: `roles/run.viewer` to read which revisions take traffic, `roles/secretmanager.admin` to take a role off a secret and to delete one, and `roles/redis.admin` to delete the instance. Without them the commands answer `PERMISSION_DENIED`. Have the project's administrator grant them for the length of this and take them away after:

```
for ROLE in roles/run.viewer roles/secretmanager.admin roles/redis.admin; do
  gcloud projects add-iam-policy-binding <PROJECT_ID> \
    --member="user:<YOUR_ACCOUNT>" --role="$ROLE" --condition=None
done
```

A new grant can take a minute or two to work. Then, in this order:

1. Set `redis: false` and keep the block. The block is what makes a deployment unbind the variables and what makes `blossm project check` look for what is left: removing it now would hide all of it.
2. Deploy again each procedure that was attached, the six kinds, each with `--account <YOUR_ACCOUNT>`. `redis: false` changes new revisions only.
3. See that no old revision of any of them still receives traffic. For each service, this shows only the newest revision, at 100 percent, with no tag on an older one:

   ```
   gcloud run services describe <service> --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='value(status.traffic)'
   ```

4. Run `blossm project check -e <env> --for <procedure> --account <YOUR_ACCOUNT>` for each of them. For every `access of <procedure> to Redis secret <secret>` row that is `EXTERNAL`, remove the role from that procedure's runtime identity, the account under `runtimeServiceAccounts` in its **blossm.yaml**:

   ```
   gcloud secrets remove-iam-policy-binding <secret> --member=serviceAccount:<runtime-identity> --role=roles/secretmanager.secretAccessor --condition=None --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   ```

   A row that is `READY` with `no unconditional binding given by a deployment remains` has nothing of a deployment's left. A binding under a condition is not a deployment's, is not looked for and is left to whoever made it.

5. Delete what may still be billed. With the block there and the switch off, `blossm project check` and `blossm project setup` read the instance and the two secrets, and say `RETAINED RESOURCES MAY STILL BILL` while any is there:

   ```
   gcloud redis instances delete blossm-cache --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   gcloud secrets delete blossm-redis-connection --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   gcloud secrets delete blossm-redis-auth --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   ```

6. Run `blossm project check` once more for every procedure. Only when it shows every access row and every retained row `READY`, and `fixedEgress` is off too, remove the block, if you want it gone. Removing the block opts out of all of the above: nothing of the cache is read, reported or unbound after that. It is the last step, never an earlier one.
7. Have the three roles taken away again: the same loop with `remove-iam-policy-binding`.

## Fixed outbound

With `fixedEgress: true`, the eight kinds named under [What a deployment does](#what-a-deployment-does-1), where a procedure names no network of its own, leave for the internet from one regional address the project keeps, so another party can allow that one address.

```yaml
          serviceNetworking:
            redis: false
            fixedEgress: true
```

### What setup makes

After the shared part and after anything of the cache's, in this order, reading the project again after each:

1. The APIs `compute` and `redis`, the read roles above, the network and its subnet, as for the cache. The account that applies needs `roles/compute.networkAdmin`.
2. The router `blossm-egress` on `blossm-services` in the region.
3. The regional address `blossm-egress`, Premium tier. It is billed from the moment it is reserved, so setup makes it only once you type `CREATE blossm-egress IN <project>` at a terminal.
4. The Cloud NAT `blossm-egress` on that router: manual addresses, that address alone, every range of the subnet, 64 ports per instance at least.

Setup also reads the network's default route to the internet, which comes with the network and is never made: none, or another default route taken before it, is `DRIFT`. Another Public NAT on the network that already translates the subnet, a router on another network, a NAT with another address, an address in the Standard tier or in use by anything but the router are `DRIFT` before the address is reserved. Logging on the NAT or more ports are yours and only `EXTERNAL`. Whether a service is seen leaving by the address stays `EXTERNAL`: only a deployed service shows it. Setup never prints the address. To learn it:

```
gcloud compute addresses describe blossm-egress --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='value(address)'
```

### What a deployment does

A deployment reads the same rows first, as for the cache, and refuses where one is not ready. Then eight kinds of procedure are deployed onto `blossm-services` with `--vpc-egress=all-traffic`, and leave for the internet by the address: `command`, `fact`, `projection`, `job`, `view-composite`, `command-gateway`, `fact-gateway` and `view-gateway`. Only the six kinds that use the cache, and only with `redis: true`, carry the tag `blossm-redis` and its two secrets; every other is deployed with `--clear-network-tags`.

The two stores, `event-store` and `view-store`, never leave by the address: sending all of a service's traffic into a network conflicts with the public-IP Cloud SQL connection a store reaches PostgreSQL by. A store is deployed as it is with the switch off: on no network, or on its own `vpcEgress`.

A procedure that names a network of its own under `vpcEgress` keeps it, with only its private traffic sent through it, and does not leave by the address. A procedure on `blossm-services`, through either switch, is in the default region of **config.yaml**, where setup made the network: one whose **blossm.yaml** names another `region` is refused before anything is built, named by where it is.

### Turning it off

As with the cache, every command below runs as one operator account, `<YOUR_ACCOUNT>`, in `<PROJECT_ID>`. It needs four roles for the length of this, `roles/run.viewer`, `roles/compute.viewer`, `roles/logging.viewer` and `roles/compute.networkAdmin`, granted first by the project's administrator, `<ADMIN_ACCOUNT>`:

```
for ROLE in roles/run.viewer roles/compute.viewer roles/logging.viewer roles/compute.networkAdmin; do
  gcloud projects add-iam-policy-binding <PROJECT_ID> \
    --member="user:<YOUR_ACCOUNT>" --role="$ROLE" --condition=None \
    --account=<ADMIN_ACCOUNT>
done
```

Then, in this order:

1. Set `fixedEgress: false` and keep the block, which is what makes check look for what is left.
2. Deploy again every procedure of the eight kinds, each with `--account <YOUR_ACCOUNT>`.
3. See, as for the cache, that no old revision of any of them still receives traffic:

   ```
   gcloud run services describe <service> --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='value(status.traffic)'
   ```

4. Confirm that setup made the NAT and the address, and did not take them as it found them. Setup records neither. In the project's audit log, the address's `insert` and the router's `patch` that added the NAT are the account that ran setup's:

   ```
   gcloud logging read 'logName:"cloudaudit.googleapis.com%2Factivity" AND protoPayload.resourceName:("addresses/blossm-egress" OR "routers/blossm-egress")' --freshness=400d --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='table(timestamp,protoPayload.methodName,protoPayload.authenticationInfo.principalEmail)'
   ```

5. Confirm that nothing but Blossm's procedures uses the subnet: no instance is on it, and every Cloud Run service or job on `blossm-services` is a procedure of this workspace:

   ```
   gcloud compute instances list --filter='networkInterfaces.subnetwork~/subnetworks/blossm-services$' --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   gcloud run services list --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='table(metadata.name,spec.template.metadata.annotations."run.googleapis.com/network-interfaces")'
   gcloud run jobs list --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='table(metadata.name,spec.template.metadata.annotations."run.googleapis.com/network-interfaces")'
   ```

   If either step cannot be confirmed, keep the NAT and the address and keep the block: skip step 6, and check goes on reporting them.

6. Delete the NAT, then release the address. Stop there: the router `blossm-egress` is free, may hold what others have put on it, and stays.

   ```
   gcloud compute routers nats delete blossm-egress --router=blossm-egress --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   gcloud compute addresses delete blossm-egress --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   ```

7. Run `blossm project check -e <env> --for <procedure> --project <PROJECT_ID> --account <YOUR_ACCOUNT>`. With the switch off it reads only the address and the NAT, and says `RETAINED RESOURCES MAY STILL BILL` while either is there. Remove the block only when both switches are off and every row is `READY`.
8. Have the administrator take the four roles away again: the same loop with `remove-iam-policy-binding`, as `<ADMIN_ACCOUNT>`.

Turning either switch off leaves the other as it was: the network, subnet and anything the other switch made are untouched.

### What is assumed about gcloud here

None of this has been run against a real project. Every command and every answer was held against a stand-in for gcloud. A first real run shows whether each read answers in the form taken here, whether the private services connection is ready when its command returns, whether the instance says its persistence is off, whether a service connects over TLS with what the secrets hold, whether the router, address and NAT read in the forms taken here, and whether a service's outbound traffic is seen from the address.

1. [Compute](#compute)
2. [Databases](#databases)

## Compute 

1. [GCP](#gcp)
2. [Others](#others)

### GCP 

Below are instructions for how to orchestrate your Blossm procedures on Google's Cloud Run serverless infrastructure. Each GCP Organization corresponds to a `network`, and each GCP project within that network corresponds to an environment. The `production` environment is required, but feel free to skip setting up `development`, `staging`, and `sandbox`, if you don't yet need them.

Within each GCP project, you'll be using:

* __Cloud Run__ to serve your Blossm procedures as serverless functions.
* __Cloud Pub/Sub__ to publish messages when `events` are logged, which in turn trigger the execution of relevant `projections`.
* __Cloud Tasks__ to schedule procedure execution on a queue to manage load.
* __Cloud DNS__ to manage your network's top-level domain and any subdomains in your network.
* __Cloud Storage__ to store any static Roles your Blossm application may want to reference, and any encrypted secrets you may want to save ahead of time to give your app runtime access to.
* __Cloud KMS__ to manage cryptographic keys for JWT token signing and to encrypt any secrets you may want to reference during the runtime of your app.
* __Cloud IAM__ to manage permissions and create Service Accounts.
* __Cloud Scheduler__ to schedule commands to be executed later.
* __Cloud Memorystore__ for using a shared cache between procedures for optimization.


#### Web domains

1. Get a domain where your network and websites can be accessed.
    * This is the `--network` you give `blossm init`, written as the `network` property of **config.yaml**.
    * If you're building on top of another network's Blossm core layer, that network's domain is the `--core-network` you give `blossm init`.

2. Setup a [Google Workspace](https://workspace.google.com/) account for your domain and create an email address for yourself under this domain. 
    * Go through the steps to setup and verify your domain and setup a gMail account. Sometimes the verification process takes some time to work properly, the MX and TXT records take up to 12 hours to take effect.
    
You should now have access to GCP under your new Google account!

#### GCP project environments

1. Go to GCP. Create separate projects called "production", "sandbox", "staging", and "development" where each environment is contained within your domain’s organization. The project ID’s can be whatever.
    * Set the billing account for the projects when prompted.

2. Each project's id is the `--project` you give `blossm init` for that environment, written under **vendors.cloud.gcp.projects** in **config.yaml**. Write the project's number under **vendors.cloud.gcp.computeUrlIds**, or let `blossm project setup` write it.

#### CLI prereqs

1. Download and install the gcloud at https://cloud.google.com/sdk/docs/quickstarts. Move the folder into your home directory and make it invisible ~/.google-cloud-sdk.
Install by running `~/.google-cloud-sdk/install.sh`

2. Run `gcloud auth login` and login to your 

3. Install the beta commands with `gcloud components install beta`. `blossm deploy` submits with `gcloud beta builds submit`, the release track that streams a build's Cloud Logging output to your terminal.

4. Grant the account you deploy with `roles/logging.viewer` on each project, the permission needed to read that build output.

#### Networking

Set up your network domain.

1. Verify that you own the domain on [this site](https://search.google.com/u/1/search-console/users?resource_id=sc-domain).
    * Click **Search Property** at the top left.
      * Click Add property.
      * Add your domain on the left side under *Domain*, and click continue.

2. In the `production` project:
    * In **Network Services > Cloud DNS**, enable Cloud DNS.
      * Create a public DNS Zone named **“network”**. With DNS name \[your-domain\].
        * Turn on DNSSEC.
      * Set the Name servers of your domain in its domain registry to the data of the NS record set.
      * If you set TXT and MX records in your domain registry as part of step 3 of Initial Setup, move those records to GCP also.
  
3. In the `development` project:
    * In **Network Services > Cloud DNS**, enable Cloud DNS.
      * Create a public DNS Zone named **“network”**. With DNS name dev.\[your-domain\].
        * Turn on DNSSEC.
      * Note the NS Data domains. There should be four.

4. Back in the `production` project:
    * Add a record set named dev.\[your-domain\] of type NS. 
    * Add the NS data domains from step 2 as name servers.

5. Repeat steps 2 & 3 with the `sandbox` and `staging` projects using snd.[your domain] and stg.[your domain].

6. Open [Search Console](https://search.google.com/search-console) and add your domain as a property.
    * Click the property menu at the top left, then **Add property**.
    * Choose **Domain**, enter your domain, and continue. You’ll be given a TXT record to use. Keep this site open.

7. Back in the `production` project:
    * Add a record set for your domain of type TXT. For the value, use the one shown in step 6.

8. Click Verify in Search Console. Sometimes it takes a little while for the TXT record to propagate, so keep trying to verify if you don’t succeed at first.

Once you own the domain, a Domain property for one of its subdomains, such as dev.\[your-domain\], is verified automatically when you add it.


#### VPC

No procedure needs a VPC network, and none is attached through a Serverless VPC Access connector. The one network Blossm makes is the one its services reach the cache over, which `blossm project setup` makes when you turn it on: see [The cache, and the network services reach it over](#the-cache-and-the-network-services-reach-it-over).


#### Permissions

Lets specific Blossm processes manipulate specific parts of your compute infrastructure on your behalf, and gives your developers specified access to certain Blossm CLI tools.

1. In the `development` project:
  * In **Cloud Build**, enable the Cloud Build API. 
  * In **IAM & Admin > Roles**, create a Role named **“Blossm Developer”** with id **“BlossmDeveloper”** in Alpha role launch stage. This will be the role given to developers’ machines. Give it the permissions:
      * **storage.buckets.create** - allows the machine to create storage buckets.
      * **storage.objects.create** - allows the machine to store objects in buckets, including the build artifacts and the encrypted key in a storage bucket.
      * **cloudkms.cryptoKeys.create** - allows the machine to create crypto keys.
      * **cloudkms.cryptoKeyVersions.useToEncrypt** - allows the machine to encrypt a message using a Crypto key.
      * **cloudtasks.queues.create** - allows the machine to create task queues.
      * **cloudtasks.tasks.create** - allows the machine to create tasks.
      * **iam.serviceAccounts.actAs** - allows the machine to execute commands.
   * In **IAM & Admin > Service Accounts**, grant the **Service Account User** role to the **Cloud Build** service account on the **\[projectNumber\]-<span>compute</span>@developer.gserviceaccount.com** Service Account. See [here](https://cloud.google.com/cloud-build/docs/deploying-builds/deploy-cloud-run) and [here](https://cloud.google.com/run/docs/reference/iam/roles#additional-configuration) for more info.
      * Do this by clicking the checkbox next to the **\[projectNumber\]-<span>compute</span>@developer.gserviceaccount.com** Service Account in the table, then clicking **Show info panel** at the top right.
      * Click **Add member** and locate the **\[projectNumber\]@cloudbuild.gserviceaccount.com**. Select the **Service Account User** role, then save.
   * **In IAM & Admin > IAM**, add the following roles to the **@cloudbuild.gserviceaccount.com** service account (the same one from the previous step):
      * **Cloud Run Admin** - allows the build process to deploy services.
      * **Cloud Tasks Queue Admin** - to create queues.
      * **DNS Administrator** - to configure domains. This role can be granted on the environment's DNS zone alone instead of the whole project: a build only reads and adds records in that zone.
      * **Pub/Sub Admin** - to create topics and subscriptions, and to let Pub/Sub's own account use the dead-letter topic and the subscriptions of projections and of commands that run on events.
      * **Cloud Scheduler Admin** - to create and modify jobs.
      * **Cloud KMS CryptoKey Signer/Verifier** - to sign and verify messages. Used in integration tests.
      * **Cloud KMS CryptoKey Encrypter/Decrypter** - to encrypt and decrypt messages. Used in integration tests.
      * **Cloud KMS Admin** - to create keys for private event-stores.
      * **Service Account User** - to assign a push subscription to a Cloud Run service. 
   * In **IAM & Admin > IAM**, remove any roles associated with the **\[projectNumber\]-<span>compute</span>@developer.gserviceaccount.com** service account, and instead grant it the following roles:
      * **Cloud Run Invoker** - allows a service to invoke other services.
      * **Storage Object Viewer** - allows a service to access buckets for secrets and roles.
      * **Cloud KMS CryptoKey Encrypter/Decrypter** - to decrypt encrypted values.
      * **Cloud KMS CryptoKey Signer/Verifier** - to sign data with encryption keys, and verify the signatures.

   **Alternative: a named build identity.** Instead of the default **@cloudbuild.gserviceaccount.com** account, builds can run as a service account you create, named under `vendors.cloud.gcp.buildServiceAccounts.<env>` in **config.yaml**. Give it the build roles listed above, plus **Logs Writer** on the project, and **Storage Object Viewer** on the bucket `gs://[project-id]_cloudbuild` that `blossm deploy` uploads source to. Use its email wherever these instructions name the Cloud Build account, including domain ownership in step 3. Each person who deploys needs **Service Account User** on it, **Cloud Build Editor**, **Service Usage Consumer** and **Logs Viewer** on the project, and **Storage Object Admin** on that bucket.

   **Narrower alternative: one identity per service.** Instead of sharing the default identity above, a procedure can name its own runtime identity under `runtimeServiceAccounts.<env>` in its `blossm.yaml`. `blossm deploy` then creates that identity if it is missing, using the deployer's own credentials, and the build grants it exactly the services, queues and declared keys the procedure uses. No per-service IAM commands are needed. The first deployment of a new identity, and the first of a service that queues tasks, needs a deployer who may create service accounts and set their policy. See [Access granted by each deployment](packages/cli/utils/merge_cli_template/README.md#access-granted-by-each-deployment).
   * In **IAM & Admin > Service Accounts**
      * Create a service account named **“Cloud Run PubSub Invoker”** with ID **cloud-run-pubsub-invoker@**. Give it no project roles: each deployment grants it **Cloud Run Invoker** on its own service. Every event subscription pushes as this account: a projection's, and a command's that runs on events. See [Event subscriptions](#event-subscriptions).

2. Repeat step 1 with the `production`, `sandbox` and `staging` projects.

3. In the **development** project:
    * Give the **@cloudbuild.gserviceaccount.com** service account ownership over the environment's domain, so its builds can map gateway subdomains to services. In [Search Console](https://search.google.com/search-console):
      * Select the property for the environment's domain from the top-left menu, for example dev.\[your-domain\]. Add it as a Domain property first if it isn't listed.
      * Open **Settings**, then **Users and permissions**.
      * Click **Add user**, enter the email address of the **@cloudbuild.gserviceaccount.com** service account, and choose the **Owner** permission.

   Ownership of an environment's domain covers the gateway subdomains beneath it, so the build of one environment does not need ownership of your whole domain.

4. Repeat step 3 with the **production**, **sandbox** and **staging** projects.

**Public gateways and domain restricted sharing.** Command, fact and view gateways are the only public services. They are deployed with Cloud Run's invoker check turned off for that one service, not with an `allUsers` binding, so they work in organizations that enforce domain restricted sharing (`constraints/iam.allowedPolicyMemberDomains`, the default for organizations created since 2024). No organization policy change is needed. See [Private and public stores](packages/cli/utils/merge_cli_template/README.md#private-and-public-stores).

#### Authentication

Create keys that will be used by your application to verify the authenticity of certain functionality.

1. In the `development` project:
    * In **Security > Cryptographic Keys**, enable **Cloud KMS**.
    * Create a global Key Ring named **“jwt”**. 
      * Create a Generated key named **“access”** for Asymmetric signing using Elliptic Curve P-256 - SHA256 Digest.
      * Create two other keys in the same ring with the same specs named **“challenge”** and **"updates"**.

2. Repeat step 1 with the `production`, `sandbox` and `staging` projects. 

#### Blockchain 

Blossm keeps a blockchain in your `event-store` which can be useful when auditing your system. Information for verifying the authenticity of any event is stored in your blockchain. Configuring it is easy:

1. In the `development` project:
    * In **Security > Cryptographic Keys**, enable **Cloud KMS**.
    * Create a global Key Ring named **“blockchain”**. 
      * In it, create a Generated key named **“producer”** for Asymmetric signing using Elliptic Curve P-256 - SHA256 Digest.
      * Create another Generated key named **“private”** for Symmetric signing with a rotation period of your choosing. 90 days is fine.

2. Repeat step 1 with the `production`, `sandbox` and `staging` projects. 

3. In your **config.yaml** file, change the `blockSchedule` property to reflect how often you want blocks issued. Note that snapshots of each root also get made and stored when creating a block. 

#### Secrets 

Configure the storage of encrypted secrets that your application decrypts and uses during runtime using Blossm tools.

1. In the `development` project:
    * In **Security > Cryptographic Keys**, create a global Key ring named **“secrets-bucket”**. No need to create a key in it.

2. Repeat step 1 with the `production`, `sandbox` and `staging` projects. 

3. Back in the `development` project:
    * In **Storage > Browser**, create a storage bucket where encrypted secrets will be stored.
    * Give it some unique name, like "development-secrets-12345".
    * Keep all the default options, or change them if you want.

4. Repeat step 3 with the `production`, `sandbox` and `staging` projects. 

5. Update the top level Blossm `config.yaml` so that the properties **vendors.cloud.gcp.secretsBuckets** reference the secrets Storage bucket names.

The command to save a secret using the CLI is:

```javascript
blossm secret create mongodb -m <YOUR-SECRET> -e <development, staging, sandbox, or production>
```

#### Roles

Configure the storage of roles that your application uses during runtime.

1. In the `development` project:
    * In **Storage > Browser**, create a storage bucket where your roles.yaml file will be stored.
    * Give it some unique name, like "development-roles-12345".
    * Keep all the default options, or change them if you want.

2. Repeat step 1 with the `production`, `sandbox` and `staging` projects. 

5. Update the top level Blossm `config.yaml` so that the properties **vendors.cloud.gcp.rolesBuckets** reference the role Storage bucket names.

#### Tasks

Configure the task queues that Blossm uses to manage load and asychronisity.

1. In the `development` project:
    * In **APIs & Services**, select the **Cloud Tasks API**.
      * Enable the API.
    * In **App Engine**, click **"Create an Application"** in us-central1.
      * There’s no need to fill out subsequent forms. Just cancel out.
 
2. Repeat step 1 with the `production`, `sandbox` and `staging` projects. 

Each deployment creates the queues its procedure answers and gives every one the same retry policy, which `@blossm/task-queue` owns. A deployment also sets the policy again on a queue that is already there.

| Setting | Every queue | Why |
| --- | --- | --- |
| Attempts | 200 | A task that can never succeed ends, and its end can be counted. |
| Task age | No limit (`0s`) | Only the attempts end a task, so a long outage does not delete it early. |
| Backoff | 10 seconds, doubling 8 times, then once an hour | A task that always fails is not a hot loop, and has about 8 days of attempts. Cloud Tasks may slow a busy queue further, and deletes any task that is 31 days old. |
| Logging | Every attempt (`1.0`) | Cloud Tasks' own logs show an attempt that never reached the service. |

Cloud Tasks has no dead letters: a task whose 200th attempt fails is deleted. The service that fails it writes one structured log entry whose message is `cloud_task_terminal_failure`, with the queue, the task, its retry and execution counts, the previous response and reason, the status it answered with, the method and the pattern of the route, such as `/:id`. It holds no body, query string, token, header or address. It is one entry with the same fields in every environment, so one filter on `jsonPayload.message` counts it. Count it, and alert on it, to know that work was lost. The entry makes the loss visible and does not make the work recoverable: what the task carried is gone, and whether it can be done again depends on the procedure. Work whose loss could leave someone with access they should no longer have must not rest on a queue alone.

Treat the entry as a hint, never as proof. The Cloud Tasks headers it is read from are informational, and anything allowed to invoke the service can send them. Public gateways never write it, because anyone can call them. Before acting on an entry, find Cloud Tasks' own `AttemptResponse` log for the same queue and task, and do not send work again or acknowledge anything on the entry alone.

A queue made by hand with `blossm queue create` gets the same policy.

#### Event subscriptions

An event store publishes a notice of each event it saves to the Pub/Sub topic `<action>.<domain>.<service>`. A procedure that declares `events` in its **blossm.yaml** gets one push subscription per action when it is deployed:

```yaml
events:
  - domain: challenge
    service: core
    actions:
      - issue
      - answer
```

A projection declares the events it projects this way. A command can declare the same block, unchanged, to also be run once for each such event that is saved; see the README of `@blossm/command-event` for how its **main.js** is written. Each deployment creates its own subscriptions and grants, so there is no command to run per procedure.

Once per project, before the first of either is deployed:

1. Create the **cloud-run-pubsub-invoker@** service account, as described under [Permissions](#permissions). Every subscription pushes as it, and each deployment lets it invoke that one service.
2. Let Pub/Sub's own account make tokens for it. Either click **"Grant"** as described in step 13 of [Deploying](#deploying) after the first subscription exists, or run:

    ```
    gcloud iam service-accounts add-iam-policy-binding \
      cloud-run-pubsub-invoker@<PROJECT_ID>.iam.gserviceaccount.com \
      --member=serviceAccount:service-<PROJECT_NUMBER>@gcp-sa-pubsub.iam.gserviceaccount.com \
      --role=roles/iam.serviceAccountTokenCreator \
      --condition=None \
      --project=<PROJECT_ID>
    ```

A projection's and a command's subscriptions are delivered the same way. A projection is pushed at its service's address, a command at a route of its own:

| Setting | Every push subscription |
| --- | --- |
| Route | For a command, `/_events/<action>.<domain>.<service>` on its own service. For a projection, the service's address. |
| Acknowledgement deadline | 600 seconds, the longest Pub/Sub allows. A command's `timeout` may not be longer, and its build is refused if it is. |
| Retry | After 10 seconds at first, 600 at most. |
| Dead letters | After about 20 failed attempts the notice is moved to the topic `event-dead-letters`. Pub/Sub counts attempts as best it can, so it may be a few fewer or more. |
| Retention | 7 days. |
| Expiry | Never. |

A redeploy sets all of these again on a subscription that is already there, so one made by an earlier version is brought up to date. It never moves a subscription to another topic or address: the build stops instead.

A command's events must come from PostgreSQL event stores in the same workspace.

##### Dead letters

Each project has one topic named `event-dead-letters` and one pull subscription of the same name, created by the first deployment of a projection or of a command that runs on events. A notice lands there when a command or a projection could not finish its work in about 20 attempts. The dead letter is kept for 31 days, the longest Pub/Sub keeps a message, and then dropped, so look and send again within that time. Nothing alerts you that one has arrived yet; that comes with a later change. The event itself stays in its store whatever happens, and the notice says which one. A notice holds the event's hash, root, action, domain, service and network and the time it was saved, never its payload.

The account you run these steps as needs two roles on the project, which an account that only deploys does not have: `roles/pubsub.subscriber` to pull and acknowledge a dead letter, and `roles/pubsub.publisher` to send its notice again. Without them the commands below answer `IAM_PERMISSION_DENIED`. Grant them for the length of the recovery and take them away after:

```
for ROLE in roles/pubsub.subscriber roles/pubsub.publisher; do
  gcloud projects add-iam-policy-binding <PROJECT_ID> \
    --member="user:<YOUR_ACCOUNT>" --role="$ROLE" --condition=None
done
```

A new grant can take a minute or two to work. When you are done, run the same loop with `remove-iam-policy-binding`.

To look at what is there, without removing anything:

```
gcloud pubsub subscriptions pull event-dead-letters \
  --project=<PROJECT_ID> --limit=10 --format=json > dead-letters.json
```

Each entry has an `ackId` and a `message`. `message.data` is the notice as it was first published, encoded in base64, and `message.attributes.CloudPubSubDeadLetterSourceSubscription` names the subscription of the command or projection that failed. To read the first notice:

```
jq -r '.[0].message.data' dead-letters.json | base64 --decode > notice.json
cat notice.json
```

Find the cause in that command's logs, where each failure is logged with the event's hash, and fix it. Then send the notice again and, only once that has succeeded, remove the dead letter. The first command publishes the same bytes to the topic they first went to, and `&&` runs the second only if the first succeeded:

```
gcloud pubsub topics publish \
  "$(jq -r '"\(.action).\(.domain).\(.service)"' notice.json)" \
  --project=<PROJECT_ID> --message="$(cat notice.json)" \
&& gcloud pubsub subscriptions ack event-dead-letters \
  --project=<PROJECT_ID> --ack-ids="$(jq -r '.[0].ackId' dead-letters.json)"
```

Do the two in this order and never the other way round: a notice acknowledged before it is published again is gone if the publish fails. An `ackId` is good for 600 seconds after the pull; pull again if it has lapsed. The notice goes to every subscriber of that topic again, which is safe: a command that already finished the work answers without redoing it, and a projection rebuilds the same view. If the cause is not fixed, the notice comes back to the dead letters after about another 20 attempts.

A projection's dead letter can also be put right without its notice: fix the cause, replay the projection, wait for its queues to empty, check the view, and then acknowledge the dead letter. A replay rebuilds the view. It does not send again what the projection pushed to connected clients.

Email addresses, codes, tokens and other personal or secret values never go into a log line, a label, a notice or the event that records a command's completion. A command that needs such a value reads it from the stored event, encrypted there if it is secret, and refers to the event by its hash everywhere else.

#### Gateway load balancer

Put your public gateways behind a load balancer with a rate limit. Without this step nothing limits how fast a client can call a gateway. Each gateway's deployment then adds itself to the load balancer; this step creates the shared parts once. Expect roughly $25 to $30 a month per environment at low traffic.

1. In the `development` project, enable the **Compute Engine API** and the **Certificate Manager API**.

2. Create the shared parts. `gateways` is the name used throughout; replace `PROJECT` with the project id.

    ```
    gcloud compute addresses create gateways --global --ip-version=IPV4 --project=PROJECT

    gcloud compute security-policies create gateways --project=PROJECT

    gcloud compute security-policies rules create 1000 --security-policy=gateways --project=PROJECT \
      --src-ip-ranges="*" --action=throttle --enforce-on-key=IP \
      --rate-limit-threshold-count=300 --rate-limit-threshold-interval-sec=60 \
      --conform-action=allow --exceed-action=deny-429

    gcloud certificate-manager maps create gateways --project=PROJECT

    gcloud compute backend-services create gateways-default --global \
      --load-balancing-scheme=EXTERNAL_MANAGED --project=PROJECT

    gcloud compute url-maps create gateways --default-service=gateways-default --global --project=PROJECT

    gcloud compute target-https-proxies create gateways --url-map=gateways \
      --certificate-map=gateways --global --project=PROJECT

    gcloud compute forwarding-rules create gateways --global --load-balancing-scheme=EXTERNAL_MANAGED \
      --address=gateways --target-https-proxy=gateways --ports=443 --project=PROJECT
    ```

    The rule allows each client address 300 requests a minute to each gateway, counted separately per gateway, and answers 429 beyond that. Change the two threshold numbers to suit your traffic. `gateways-default` has no backends on purpose: it answers hostnames that no gateway owns.

3. Let the build identity add gateways to the load balancer. It needs to create network endpoint groups and backend services, edit the url map, use the security policy (`compute.securityPolicies.use`, `compute.backendServices.setSecurityPolicy`), and create Certificate Manager certificates and map entries. **Compute Load Balancer Admin** (`roles/compute.loadBalancerAdmin`) and **Certificate Manager Editor** (`roles/certificatemanager.editor`) are expected to cover these; confirm what each holds with `gcloud iam roles describe` before granting.

4. Read the address, and name the load balancer in your **config.yaml**:

    ```
    gcloud compute addresses describe gateways --global --project=PROJECT --format="value(address)"
    ```

    ```yaml
    vendors:
      cloud:
        gcp:
          loadBalancers:
            development:
              urlMap: gateways
              certificateMap: gateways
              securityPolicy: gateways
              address: <the address>
    ```

5. Repeat steps 1 to 4 with the `production`, `sandbox` and `staging` projects.

Gateways deployed after this are reachable from the internet only through the load balancer. A gateway's certificate is issued a few minutes after its first deployment.

A gateway that was already deployed without a load balancer keeps its Cloud Run domain mapping and its `CNAME` record. Remove both before redeploying it: its build cannot create the `A` record while the `CNAME` exists. See the [build generator's guide](packages/cli/utils/merge_cli_template/README.md#gateways-behind-a-load-balancer) for what each deployment adds.

###### [Deploy your database](#databases) and [onboard a developer](#new-developer-onboarding), then proceed to the next section.

#### Deploying 

At this point you should have the majority of GCP configured, your MongoDB Atlas stores configured, and your **config.yaml** almost entirely filled out to tie it all together.
  * **vendors.gcp.computeUrlIds** should still be blank. You'll get to this soon. 

You're now ready to deploy your first procedures. You'll do so while filling out a few final peices of your GCP along the way.

1. * In **APIs & Services**, select the **Cloud Run API**.
      * Enable the API.

2. In your blossm directory, `cd services/animals/domains/birds/event_store`.

3. Deploy your event store, `blossm deploy`. This should take about 5 minutes as it runs all of your unit and integration tests, wires up the store with everything it needs to do its job, and deploys it to the network where it immediately becomes available.

4. In **Cloud Run**, there should be one row in the table, which represents the event store you just deployed. Click it.
Somewhere at the top, you should see the service’s URL, which ends in **XXXXXXXXX.<region>.run.app**. Copy the **XXXXXXXXX** part of the address and paste it in your **config.yaml** for the **computeUrlIds** property.

5. Now let's go to your command, `cd ../commands/chirp`.

6. Deploy it with `blossm deploy`. Instead if you had wanted to run unit test locally, try `blossm test`. If you want to run unit and integrations tests remotely, go with `blossm deploy --dry-run`. Add `-e <production | sandbox | staging | development>`, otherwise the default environment specified in **config.yaml** is used.

7. Now let's go to the command gateway, `cd ../../command_gateway`.

8. Deploy it with `blossm deploy`. By the way, check out the **blossm.yaml** of each of these folders were deploying from to get a sense of how they work.

9. It takes about 20 minutes for a new URL to become available the first time you deploy it, so sit tight, you'll soon be able to issue your first command to `https://c.bird.animals.<YOUR_NETWORK>/chirp`

10. Now let's deploy the procedures you'll need to read the data. Go to your projection `cd ../../../../../views/stores/dashboard/view_store`.

11. Deploy it with `blossm deploy`. 

12. Next, your projection `cd ../projection` followed by `blossm deploy`

13. * In **Pub/Sub > Subscriptions**, there should be one row in the table, which represents the subscription from the projection you just deployed. Click it.
      * Click **Edit** at the top. 
      * Under "Enable authentication", you should see a form that pops up that says "Cloud Pub/Sub needs the role roles/iam.serviceAccountTokenCreator granted to service account [<SOME IDENTIFIER>]@gcp-sa-pubsub.iam.gserviceaccount.com on this project to create identity tokens. You can change this later.".
        * Click **"Grant"**. You'll only have to do this once per project, for every event subscription: those of projections and those of commands that run on events. [Event subscriptions](#event-subscriptions) gives the same grant as a command.

14. Lastly you'll want to deploy your view gateway, `cd ../../view_gateway` and `blossm deploy`

15. Again, it takes about 20 minutes for a new URL to become available the first time you deploy it, so sit tight, you'll soon be able to access your first view at `https://v.<YOUR_NETWORK>/dashboard`

16. If you ever want to replay events over your projection to update the view store, run `blossm replay` within the projection directory.


### Others

Only a GCP adapter is currently implemented. If other's are needed, I'd be happy to support their development.

## Databases

1. [MongoDB Atlas](#mongodb-atlas)
2. [Others](#others)

### MongoDB Atlas

Below are instructions for setting up `view-stores` or `event-stores` on MongoDB Atlas, connected to from GCP. To connect from another compute infrastructure, some modifications may be warranted to get the most out of your setup.

1. (Create a MongoDB Atlas account)[https://account.mongodb.com/account/register].

2. Create an Organization with the name of your `network`, and a project named **"development-event-store"**.

3. Create a **Shared** cluster for free (you can upgrade this later).
    * If your compute is through GCP, have your databases also run on GCP. The **"us-central1"** region is a good starting spot if you're unsure of a region to setup in. 
    * The Cluster Tier can be kept as M0 Sandbox, and the additional settings left as-is.
    * Change the cluster name to **"event-store"**, and click Create.

4. On the left side of the screen, click on **Database access**.
    * Add a new database user.
      * Name the user **"blossm"**, create a password for it, and make sure it has access to read and write from any database.
      * Save the password to blossm on the cli with:
      ```javascript
      blossm secrets create mongodb-event-store -m <YOUR MONGODB USERPASSWORD> -e development
      ```

5. On the left side of the screen, click on **Network access**.
    * Add a new IP address to the access list.
      * If your compute is through GCP, enter the same IP address specified for your GCP VPC serverless setup, **10.8.0.0/28**.
      * You can leave a description such as "GCP default VPC serverless connection".

6. On the left side of the screen, click back to **Clusters**.
    * Click **"Connect"** on your "event-store" cluster, and then "Connect to your application".
    * You should see a connection string. You’ll want to pick out pieces of this string and them to the **config.yaml** file under **vendors.eventStore.mongodb**
      * The protocol is the bit before the ://
        * i.e. mongodb+srv
      * The host is the bit between the @ and the first /

7. In the second dropdown from the top-left, you'll see an option to **"Create a new project"**. Name this project **"development-view-store"**
  * Repeat steps 3-6 for this project.

8. Repeat steps 2-7 for the rest of your staging, sandbox, and production stores. 


### Others

Only a MongoDB adapter is currently implemented. Again, if other's are needed, I'd be happy to support.

---

# New developer onboarding

Once you've got a deployment environment set up, here's how to get a new developer writing, testing, and deploying Blossm procedures.

### GCP

1. In the `development` project:
    * In **IAM > Service Accounts**, create a Service Account for a developer’s machine with the role **Blossm Developer** given to it.
    * Create a key for this Service Account. Download it to the developers machine, and create an environment variable named **GOOGLE_APPLICATION_CREDENTIALS** that points to where the key file is stored.

2. In the `staging` project:
    * In **IAM & Admin > IAM**, add a service account.
      * Add the email of the service account created in step 1 with the role **Blossm Developer**.

3. Repeat step 2 with the `production` and `sandbox` projects if the developer should have access to those environments.

### Others

Only a GCP adapter is currently implemented.

----

# TODOs 

#### Organizational

- [x] Start documentation for Blossm. 
- [ ] Add an "examples" top level directory with a bunch of examples of what each procedure can do, from simple cases to more complex ones. 
- [x] Document MongoDB Atlas deployment info. 
- [ ] Add documentation about adding a permission once a subscription has been made. 
- [ ] Add a hello world application that is included with `blossm init`. 
- [ ] Create richer docs with more specifics about the inputs and expected outputs of certin procedure functions. 

#### Code

- [ ] Pull out GCP functionality from the `cli` directory into an `adapters` directory to make it easy to implement Blossm on other prociders.
- [ ] Pull out `//cli/src/projection/deploy/src/index` into `//procedures/projection` and write tests for it.
- [ ] Resolve leftover `TODO`s in the codebase.
- [ ] Write a script that automates the GCP deployment setup.
- [ ] Create gRPC interfaces for each procedure.


#### Design

- [ ] Implement a landing page website for Blossm.
- [ ] Implement a documentation website to accommodate rich implementation guidelines.
## Runtime policy

Toolbox development and generated services use the supported Node LTS runtime
pinned in [the runtime owner](packages/cli/utils/merge_cli_template/runtime.js).
The same module owns immutable Node, MongoDB and Docker CLI image references;
generated builds use the Docker Compose plugin instead of retired Compose v1.
After reviewing a runtime/image update, run `yarn runtime:sync` to update the
checked copies, then `yarn runtime:check` and `yarn test:runtime`. Update image
digests deliberately after verifying their official registry manifests.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the Lerna test and explicit release
workflow, frozen installs, scoped checks and npm publication verification.

EVM helpers live under `packages/onchain/evm/`: HTTP clients, the trusted-forwarder
ABI and Juicebox V6 addresses, and local ERC-2771 signing. Each package README
documents its inputs and pinned provenance. Signing returns execute calldata for
the caller to submit.
