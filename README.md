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
6. [Running a deployed network](#running-a-deployed-network)
7. [Runtime policy](#runtime-policy)
8. [TODOs](#todos)

---

# Install 

Install the CLI and initialize a network as [Setup CLI](#setup-cli) says.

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

Blossm uses 10 kinds of procedures, all of which run as services on GCP Cloud Run, configured entirely with `blossm.yaml` files, and deployed with a CLI tool:

On the write side:

* `event-store` 
  Deployed to log events with a shared schema. Events that share a `root` refer to the same entity, and can be aggregated to determine the state of that entity at any point in time. In a workspace made by `blossm init`, event stores keep their events in PostgreSQL.


* `command`
  Deployed to do a single-purpose job on-demand which has the oportunity to log events throughout it's execution. Commands can call other commands and easily interact with other Blossm procedures. They can also include any other NPM dependency that you want.


* `fact`
  Deployed to deliver some specic information about the state of the app.


* `job`
  Deployed to run a single-purpose routine on a payload it is posted, returning nothing to the caller.


* `command-gateway` 
  Deployed to permit external access to a set of `commands` under specified conditions.


* `fact-gateway` 
  Deployed to permit external access to a set of `facts` under specified conditions.


On the read side:

* `view-store` 
  Deployed to store denormalized data that is intended to be queried. In a workspace made by `blossm init`, view stores keep their views in PostgreSQL.
  

* `projection`
  Deployed to listen for Events and map their data to a `view-store`. If the projection is changed, it can be replayed on-demand using a CLI, which will update the `view-stores` with the most recent mapping.


* `view-composite`
  Deployed to answer a query by reading one or more `view-stores` and returning a response composed from them.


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

In each environment, `<network>` in these addresses is preceded by that environment's prefix, as `c.<domain>.<service>.development.<network>` for the prefix `development.`. [Setup CLI](#setup-cli) says how the prefix is chosen.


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

Here too, `<network>` is preceded by the environment's prefix, as `v(.<context>)?.development.<network>`.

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

The Blossm CLI makes it easy to spin up procedures, run tests, deploy to any environment, replay events over projections, and manage various other details of your application. It is a dependency of your project, pinned to one exact release in its `package.json` and `package-lock.json`, never a global install. With Node and npm installed, make the directory you will commit and add the release you choose, written in place of `<version>`:

<!-- owner-excerpt:start cli-install -->
```sh
mkdir example-network && cd example-network
npm init -y
npm pkg set private=true --json
npm install --save-exact @blossm/cli@<version>
```
<!-- owner-excerpt:end cli-install -->

Commit `package.json` and `package-lock.json`. Every other checkout installs exactly that release, without changing either file:

<!-- owner-excerpt:start cli-frozen-install -->
```sh
npm ci
```
<!-- owner-excerpt:end cli-frozen-install -->

Every `blossm` command is typed as `"$(npm root)/.bin/blossm" ...`, from this directory or any folder inside it. `npm root` prints the `node_modules` directory of the project you are inside, found from any folder inside it, and the command then runs in the folder you typed it in. Where none is installed, `"$(npm root)/.bin/blossm"` does not exist, so the shell fails and never runs a `blossm` installed elsewhere on the machine. Neither `npx`, which can fall back to a global install or download a package, nor `npm exec`, is used, and this directory's `package.json` holds no script named `blossm`. Where the text below names a command, as `blossm project check`, it is typed this way.

A command refuses a flag it does not have: it names the flag, never what was typed after it, does nothing and exits 1. A word that starts with a dash is read as a flag, so a folder named that way is given as a path, such as `./-draft`.

`blossm deploy` and `blossm project` run `gcloud`, and `blossm deploy` submits builds with `gcloud beta builds submit`, so install the Google Cloud CLI and its beta commands (`gcloud components install beta`) on the machine that deploys.

Then initialize the network, in a folder of its own inside this directory. Say what the network is, whether it is its own core or is built around another's, the Google Cloud project and region of the environment you are starting with, and what comes before the network in that environment's hostnames:

<!-- owner-excerpt:start init-core -->
```sh
"$(npm root)/.bin/blossm" init my-network --network example.test --kind core --project example-network-development --region us-east1 --environment-prefix development.
```
<!-- owner-excerpt:end init-core -->

A network built around another network's core is a `satellite`, and names that core and the Artifact Registry path its images are pulled from:

<!-- owner-excerpt:start init-satellite -->
```sh
"$(npm root)/.bin/blossm" init my-network --network satellite.test --kind satellite --project example-network-development --region us-east1 --environment-prefix development. --core-network core.test --core-registry us-east1-docker.pkg.dev/example-core-development/blossm
```
<!-- owner-excerpt:end init-satellite -->

Init makes the network's folder and leaves you where you were. Go into it:

<!-- owner-excerpt:start enter-network -->
```sh
cd my-network
```
<!-- owner-excerpt:end enter-network -->

Every `blossm` command after this is run inside the network's folder. `blossm project check`, `blossm project setup` and `blossm secret create` are run from the network's folder itself, where **config.yaml** is. The `--for` that `blossm project check` and `blossm project setup` are given is the procedure's path from there. `blossm test`, `blossm deploy`, `blossm lock` and `blossm replay` are run from the folder of the procedure they are for, where its **blossm.yaml** is.

`--environment-prefix` is always said, since it is in every address the network is reached at: `development.` puts the environment at `development.example.test`, and `""` puts it at `example.test` itself, as production usually is. A satellite uses the prefix its core does. Init writes the prefix under `environmentPrefixes` in **config.yaml**; an environment added later needs its own entry there, `""` for none, and a command run for an environment with no entry is refused. `--env` picks the environment, and is `development` unless you say otherwise.

Nothing is asked of Google Cloud: init only writes files, and the project does not have to exist yet. Everything you give it is checked first, and so are the names it makes from them, such as the DNS zone. If anything is not a name Google Cloud or DNS would take, init says which, writes nothing and leaves a folder that is already there as it was. Init writes only into a new folder or an empty one: a folder that holds anything, a file or a link is refused, with nothing written and nothing in it replaced.

The provided `config.yaml` is where you'll specify the configurations of your app, the `services` folder is where you'll write your write-side procedures, and the `views` folder is where you'll write your read-side procedures. A satellite also gets `services/base`, the gateways that send its sessions and challenge answers on to its core, and a projection that fills the starter's view. A core's projection pushes each update through the core's own services, which the starter does not hold, so a core starts without one: add it with `"$(npm root)/.bin/blossm" projection init` once those services are in your workspace.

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
* For a satellite, `dependencies.<core>.keys.<env>.root`, the root of the key its core gives it when it registers the network. The secret that comes with it is stored with `"$(npm root)/.bin/blossm" secret create <secretName>`, named by the `secretName` beside it.

The first version of a new password secret is `1`, which is what each store's `passwordSecret.version` is pinned to.

Once you're ready to write procedures and have made sense of how the files are organized, here's how to init each of them. Run one from the folder inside the network where the procedure is to go: it makes a folder named for its kind there, or at the path you give it after `init`, and is refused where no **config.yaml** is above that folder. As with `blossm init`, a folder that is already there must be empty: one that holds anything, a file or a link is refused, with nothing written.

<!-- owner-excerpt:start procedure-init -->
```sh
# write side:
"$(npm root)/.bin/blossm" event-store init
"$(npm root)/.bin/blossm" command init
"$(npm root)/.bin/blossm" fact init
"$(npm root)/.bin/blossm" job init
"$(npm root)/.bin/blossm" command-gateway init
"$(npm root)/.bin/blossm" fact-gateway init

# read side:
"$(npm root)/.bin/blossm" view-store init
"$(npm root)/.bin/blossm" projection init
"$(npm root)/.bin/blossm" view-composite init
"$(npm root)/.bin/blossm" view-gateway init
```
<!-- owner-excerpt:end procedure-init -->

Each procedure is a small directory made up of a `blossm.yaml` file where it's configured, and a few other files where the necessary peices of functionality can be coded. Here's some info about the file contents of each type of procedure:

The `testing` block of a `blossm.yaml` holds only what the build of that kind of procedure runs. Anything else stops the build and names the member, so a test can't be written that nothing runs. [What `testing` may hold](packages/cli/utils/merge_cli_template/README.md#what-testing-may-hold) lists the members of each kind.

A build installs the packages the CLI release names for its kind and store, each at an exact version, starting from the npm lock that release resolved for it. A `blossm.yaml` may add other packages under `dependencies` and `devDependencies`, each at an exact version such as `1.2.3`. A range, a tag, a URL or a path stops the build and names the package, and so does a package the release already names. Every install, in a build, its image and `blossm test`, is frozen: it installs what the lock names and never resolves anything, so a package of `blossm.yaml` that the lock has no entry for stops the deployment before anything is submitted.

A procedure with packages of its own keeps its own `package-lock.json`, which holds every entry of the release's lock as the release resolved it, and its own beside them. Make it, and remake it after changing those packages or upgrading the CLI, from the procedure's folder:

```sh
"$(npm root)/.bin/blossm" lock
```

It assembles the manifest a build would install, starts from the procedure's lock while that still holds the release's, otherwise from the release's, and resolves it with npm 11.21.3 against the registry, with install scripts off and in a home of its own. Only `package-lock.json` is written, and only when it differs from the lock the procedure's builds use now: its own, or the release's when it has none. Review and commit it. A procedure with no packages of its own and no `package-lock.json` needs none: `lock` says so and writes nothing. One whose `package-lock.json` already equals the release's is reported up to date. When the last package of its own is removed, `lock` rewrites its `package-lock.json` to the release's bytes; that lock can then be deleted. `lock --check` writes nothing and exits non-zero when the lock is not the one `lock` would write, which suits CI. A deployment refuses a lock that does not hold the release's entries, and names the command.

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

* `job`
  * `blossm.yaml` - Give the job a name, optionally the `domain` and `service` it is for, and the packages it depends on.
  * `main.js` - Write a function that runs with the payload the job is posted, and returns nothing.
  * `deps.js` - Export external dependencies that can be used in `main.js` and easily mocked out in tests.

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

* `view-composite`
  * `blossm.yaml` - Specify the `name` and `context` of this view-composite, and the view stores its integration tests run against.
  * `main.js` - Write a function that answers a query by reading view stores through `viewsFn`, and returns the response.
  * `deps.js` - Export external dependencies that can be used in `main.js` and easily mocked out in tests.

* `view-gateway`
  * `blossm.yaml` - Specify what the `context` of this view-gateway fateway, list the view stores that it exposes, and define the conditions that must be met for a requester to query each store. 


Once you're ready to run unit tests locally, from the procedure's folder:

<!-- owner-excerpt:start procedure-test -->
```sh
"$(npm root)/.bin/blossm" test
```
<!-- owner-excerpt:end procedure-test -->

To run the unit and integration suites a build runs, for every procedure of the network together, on your machine alone, from anywhere in the network's folder:

```sh
"$(npm root)/.bin/blossm" test --network --postgres postgres://postgres:postgres@127.0.0.1:5432/postgres
```

Each procedure is started from your source beside the procedures and stand-ins its build would start, on the PostgreSQL 17 server you name (or `TEST_POSTGRES_URL`), under schemas made for the run and dropped after it. It needs `defaults.eventStore` and `defaults.viewStore` set to `postgres`, and it uses no cloud credentials and no Docker Compose: the cloud packages are replaced by local doubles, so a passing run says nothing of Pub/Sub delivery, IAM or KMS. A call to a host the run did not start is refused as an `Unmapped host`. `--only <folder>` (repeatable) runs the procedures in a folder, and `--ignore <prefix>` (repeatable) leaves out those whose folder, from the network's root, starts with it. Packages come from the network's own `node_modules` when it holds what a procedure needs, and are otherwise installed once per lock into `.blossm/cache/deps`, which is not to be committed.

Once you're ready to run unit tests and integration tests remotely, from the procedure's folder:

<!-- owner-excerpt:start procedure-dry-run -->
```sh
"$(npm root)/.bin/blossm" deploy --dry-run
```
<!-- owner-excerpt:end procedure-dry-run -->

A dry run is test-only: it builds the service, runs the tests in Cloud Build and deploys nothing. If an integration suite fails, the build still prints the container logs and then finishes as failed, so the command exits with an error.

And finally once you're ready to deploy after running unit and integration tests remotely, from the procedure's folder:

<!-- owner-excerpt:start procedure-deploy -->
```sh
"$(npm root)/.bin/blossm" deploy
```
<!-- owner-excerpt:end procedure-deploy -->

You can always replay a projection, from its folder, with:

<!-- owner-excerpt:start projection-replay -->
```sh
"$(npm root)/.bin/blossm" replay
```
<!-- owner-excerpt:end projection-replay -->

---

# Setup deployment infrastructure 

Make sure you've setup your CLI (previous section) before taking this on.

What a project has to hold for a workspace `blossm init` wrote is what the check below reports, row by row, and `blossm project setup` makes what it can of it.

To see whether a project is ready for a procedure's first deployment, run this from the network's folder:

<!-- owner-excerpt:start project-check -->
```sh
"$(npm root)/.bin/blossm" project check -e development --for services/animals/domains/bird/event_store --account you@example.com
```
<!-- owner-excerpt:end project-check -->

To have it compare what the project is under and the account that pays for it as well, give it either or both, from shell variables so that neither is typed into the command or kept in your history:

<!-- owner-excerpt:start project-check-parent-billing -->
```sh
printf 'Parent (organizations/<id> or folders/<id>): '; read -r PROJECT_PARENT
printf 'Billing account id: '; read -r BILLING_ACCOUNT
"$(npm root)/.bin/blossm" project check -e development --for services/animals/domains/bird/event_store --account you@example.com --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT"
```
<!-- owner-excerpt:end project-check-parent-billing -->

`--parent` is `organizations/<id>` or `folders/<id>`, and `--billing-account` is the account's id alone. Neither is read from **config.yaml**, from the environment or from any file, neither is handed to `gcloud`, and neither is printed.

It reads the project your **config.yaml** names for the environment and changes nothing. It reads no secret, and refuses a project that **config.yaml** does not name. It checks for the procedure you name and for every procedure its deployment calls, and theirs, and prints one row per thing those deployments rely on:

| Status | Meaning |
| --- | --- |
| `READY` | The expected state is there. |
| `WILL CREATE` | It is not there, and the deployment itself makes it: a procedure's runtime identity before its first deployment. It holds nothing back. |
| `MISSING` | A read, **config.yaml** or the workspace shows it is not there. A procedure that is called and is not in the workspace is one of these. |
| `DRIFT` | It is there, with a setting that conflicts. |
| `UNKNOWN` | A read was refused or incomplete, so nothing is proved. |
| `EXTERNAL` | It is yours to do or confirm, where no read reaches. |

It exits 0 when every row is `READY` or `WILL CREATE`, 1 when something is `MISSING` or in `DRIFT`, 2 when a read proved nothing and 3 when only `EXTERNAL` rows are left, which it calls `PROJECT READY; EXTERNAL CONFIRMATIONS REMAIN`. It exits 64 when it refused before reading anything, as for a project or a setting **config.yaml** gets wrong, or for anything no deployment does without: the registry, the build identity and each procedure's own runtime identity, and for a `vpcConnectors` or a `vendors.cache` that **config.yaml** still names, whatever either says, and 70 when it stopped on a fault of its own and proved nothing.

To check for more than one procedure, name them another way. `--only <procedure>`, as often as there are procedures, is of those alone: what they call and is not among them is to be deployed already, and the check looks for its image in the registry and for nothing else of it. `--all` is of every procedure of the workspace but those under an `--ignore <folder>`, which is given as often as there are folders, each relative to the workspace. What the rest call under an ignored folder is to be deployed already, as with `--only`. One of `--for`, `--only` and `--all` is given, and never two.

Besides what a procedure's deployment relies on, the check looks for what a running service would fail without: each stored secret a procedure declares in `keys` or reads by name in its source, as the object `blossm secret create` wrote (`<name>.txt.encrypted` in the secrets bucket, listed and never read), and at least one enabled version of every signing key. The reads of each procedure are made together, no more than eight at once, and the rows are in the same order however they answer.

`--emit-commands` reads nothing. It prints the `gcloud` read of each thing the procedures rely on, one per line, for you to run yourself:

```sh
"$(npm root)/.bin/blossm" project check -e development --all --emit-commands
```

`blossm deploy --preflight` says what deploying would need before anything is built, in two parts:

```sh
"$(npm root)/.bin/blossm" deploy --preflight -e development --all
"$(npm root)/.bin/blossm" deploy --preflight -e development --all --account you@example.com
```

The first part asks nothing of Google Cloud. It verifies the workspace as `blossm verify` does, prints the order the procedures deploy in and lists what their deployments rely on in the project, and with `--emit-commands` prints the read of each and stops. The second part runs only when `--account` names who to read as and `--emit-commands` is not given: it reads the project as `blossm project check` does and exits as it does. It changes nothing and submits no build. The procedures are the one at the path given, or here, those named with `--only`, or all of them with `--all` and `--ignore`. It exits 1 where the workspace does not verify and 64 where it is refused, as for procedures that call each other in a circle.

The project's row compares its number with `computeUrlIds.<env>`: a number that is not written yet is `MISSING`, and one that is another project's is in `DRIFT`. The parent's row says only whether the project is under the parent `--parent` gives, as `under the parent given` or `under a different parent`, and the billing account's row only whether the account linked is the one `--billing-account` gives, as `linked to the account given` or `linked to a different account`. Neither row ever says which parent or account either is. Without its flag a row is `EXTERNAL`, yours to confirm, once the read it would be compared with has been made: so a project that is otherwise ready and is given neither flag ends at exit 3. A project with no account linked is `MISSING` with or without the flag, and a read that was refused is `UNKNOWN`. A flag given twice, empty or not in its form is refused before anything is read, without the value being said back, and so is a `projectSetup` that says something it cannot mean or that holds a parent or a billing account.

One more row stays `EXTERNAL` however ready the project is: what a database login may do, which only SQL shows. The instance, each store's database, its password secret and that secret's one version are read as `blossm project setup` reads them, by the rules under [A store kept in PostgreSQL](#a-store-kept-in-postgresql): an instance is held to what keeps it safe, where a difference is `DRIFT` and a setting the answer leaves unsaid is `UNKNOWN`, and how it was made (its edition, machine, availability, disk and backup time) is compared with what **config.yaml** chooses only to tell you: a difference there is `EXTERNAL`, yours to confirm, and what **config.yaml** does not choose is not compared. The check makes no instance, so it holds none to its profile. The check reads the list of a secret's versions and never what one holds. The person deploying also holds `roles/cloudsql.viewer` and `roles/secretmanager.viewer` on the project. A service agent Google has not made yet is `EXTERNAL` before a first deployment. The CPU quota row holds the most CPU every service checked for can count, `cpu` times `maxInstances` each, against the region's limit. Over the limit it is `MISSING`. Within it the row is `EXTERNAL`, because the read gives the limit and not what is already in use: confirm that what is in use leaves room.

The DNS zone, the build identity's role on it, and each key ring and key a procedure signs or verifies with are read as `blossm project setup` reads them, by the rules under [A zone and the keys procedures sign with](#a-zone-and-the-keys-procedures-sign-with), and a **config.yaml** or a `keys` entry setup refuses is refused by the check as well, before anything is read. A key a procedure encrypts or decrypts with is read and held to the purpose `ENCRYPT_DECRYPT`, and is `MISSING` until it is there: neither setup nor a deployment makes one, so an application's own encryption key is the operator's to make, and a key in the ring `secrets-bucket` is made by `blossm secret create`.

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

You make the project and link its billing account yourself. Setup makes no project, links no account and grants you none of the roles you need to run it. Before you run it:

* Know what the project is under, as `organizations/<id>` or `folders/<id>`, and the id of the account that pays for it. Setup takes both as `--parent` and `--billing-account` every time it is run, to plan as to apply, and changes nothing unless the project is under that parent and paid by that account. Keep them out of **config.yaml**, which may be public: put them in shell variables, as below, so that the commands you type and keep in your history hold only the variables' names.
* Hold these roles on the project yourself, each granted to your account directly and without a condition. For the APIs and the registry: `roles/browser`, `roles/serviceusage.serviceUsageAdmin` and `roles/artifactregistry.admin`. For the identities, the buckets, the key ring and the roles given on them: `roles/browser`, `roles/artifactregistry.admin`, `roles/iam.serviceAccountAdmin`, `roles/storage.admin`, `roles/cloudkms.admin` and `roles/resourcemanager.projectIamAdmin`. A role held through a group, or under a condition, is not counted. For a store kept in PostgreSQL: `roles/browser`, `roles/cloudsql.admin`, `roles/secretmanager.admin` and `roles/resourcemanager.projectIamAdmin`. For a zone and signing keys: `roles/browser`, with `roles/dns.admin` while the zone or its policy is to change and `roles/cloudkms.admin` while a key ring or a key is. Each set is asked for only while something of its part is to change, in the rows `setup authority`, `slice 4 setup authority`, `slice 5 setup authority` and `slice 6 setup authority`. Setup neither grants nor takes away any of them: they are the project's administrator's to grant and, once every part of setup is done, to take away again. An account that is the project's Owner or Editor holds setup back, as it is `DRIFT` in the check, and whoever makes a project is its Owner: grant the roles and remove that one first.
* Leave `buildServiceAccounts.<env>`, `secretsBuckets.<env>` and `rolesBuckets.<env>` in **config.yaml** as `blossm init` wrote them. Setup makes `blossm-build`, `<project>-secrets` and `<project>-roles` and no others, and refuses a **config.yaml** that names another, without saying back what it names.

From the network's folder, see what it would do:

<!-- owner-excerpt:start project-setup-plan -->
```sh
printf 'Parent (organizations/<id> or folders/<id>): '; read -r PROJECT_PARENT
printf 'Billing account id: '; read -r BILLING_ACCOUNT
"$(npm root)/.bin/blossm" project setup -e development --for services/animals/domains/bird/event_store --project example-network-development --account you@example.com --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT"
```
<!-- owner-excerpt:end project-setup-plan -->

That is a plan, which is what you get unless you ask for more. It reads the project, prints a row for the project, its parent, its billing, its billing account, its APIs, its registry, each identity, bucket and the key ring, what the build identity and you hold on each, and what you hold to run setup, in the statuses of the check, and then lists each change it would make with the `gcloud` command it would run. No address is printed: the commands show `<selected-account>` in place of yours, and `<build-identity>` and `<push-identity>` in place of the two service accounts', so a command is not one to paste as it is. The parent and the billing account are not printed either, are in none of those commands and are never written to **config.yaml**. Nothing is changed.

To make the changes, in the same shell, name the project once more:

<!-- owner-excerpt:start project-setup-apply -->
```sh
"$(npm root)/.bin/blossm" project setup -e development --for services/animals/domains/bird/event_store --project example-network-development --account you@example.com --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT" --apply --adopt example-network-development
```
<!-- owner-excerpt:end project-setup-apply -->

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

It exits 0 when there is nothing to change or everything applied and every row is `READY`, 1 when it was given a flag it does not have, when a plan has something to change, something is `MISSING` or in `DRIFT`, the question about the instance was not answered as asked, or it was told to stop while something was still to do, 2 when a read or the result of a change proved nothing, 3 when everything setup sees to is `READY` and only the database logins, which are a person's, are left, 64 when it refused before reading anything, and 70 when it stopped on a fault of its own or could not write **config.yaml**. It refuses before reading anything when a flag is missing, when `--plan` and `--apply` or `--adopt` without `--apply` are given, when the project is not the one **config.yaml** names, when `--parent` or `--billing-account` is missing, given twice, empty or not in its form, when the registry in **config.yaml** is not `<region>-docker.pkg.dev/<project>/blossm`, when the build identity, the secrets bucket or the roles bucket in **config.yaml** is not the one setup makes, and for everything the check refuses.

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

Setup makes nothing else for a key and gives nothing on one. These are made, or given, by others:

* a key a procedure declares to `encrypt` or `decrypt`: the operator makes it, since no deployment makes one, and `blossm project check` reads it as above
* a key in the ring `secrets-bucket`, which `blossm secret create` makes
* an event store's own `<service>-blockchain` ring and its keys, which that store's deployment makes, the only keys a deployment makes
* every role on a key: a deployment gives each procedure's runtime identity, and the build identity, the roles its declared use takes

**A key ring and a key can never be deleted.** So before it asks anything of the project, on every plan and every apply, there already or not, setup prints each one it is asked for:

<!-- owner-excerpt:start project-setup-permanent-kms-output -->
```text
Permanent KMS resources:
  ring projects/example-network-development/locations/global/keyRings/jwt
  key  projects/example-network-development/locations/global/keyRings/jwt/cryptoKeys/access purpose ASYMMETRIC_SIGN algorithm PQ_SIGN_ML_DSA_65
```
<!-- owner-excerpt:end project-setup-permanent-kms-output -->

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

<!-- owner-excerpt:start satellite-setup-plan -->
```sh
SATELLITE_PROJECT=example-network-development
CORE_PROJECT=example-core-development
OPERATOR=you@example.com
printf 'Parent (organizations/<id> or folders/<id>): '; read -r PROJECT_PARENT
printf 'Billing account id: '; read -r BILLING_ACCOUNT
"$(npm root)/.bin/blossm" project setup -e development --for <procedure> --project "$SATELLITE_PROJECT" --account "$OPERATOR" --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT" --core-project "$CORE_PROJECT" --plan
```
<!-- owner-excerpt:end satellite-setup-plan -->

To apply, in the same shell, the core's project is named a third time: by **config.yaml**'s core registry, by `--core-project` and by `--adopt-core`:

<!-- owner-excerpt:start satellite-setup-apply -->
```sh
"$(npm root)/.bin/blossm" project setup -e development --for <procedure> --project "$SATELLITE_PROJECT" --account "$OPERATOR" --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT" --core-project "$CORE_PROJECT" --apply --adopt "$SATELLITE_PROJECT" --adopt-core "$CORE_PROJECT"
```
<!-- owner-excerpt:end satellite-setup-apply -->

Neither flag is read from **config.yaml**, an environment variable or a file, and neither is said back. These are refused with exit 64 and nothing read: either flag given twice or not a project id, `--adopt-core` with a plan or without `--core-project`, an apply with `--core-project` and no `--adopt-core` that matches it exactly, a `--core-project` that is not the project of `core.registries.<env>` or is the project setup is run for, a core registry setup could not read as one, and `--core-project` for a network that is its own core.

The plan shows the one change with nothing of the core in it:

<!-- owner-excerpt:start satellite-setup-plan-change -->
```text
gcloud artifacts repositories add-iam-policy-binding blossm --location=<core-location> --project=<core-project> --member=<satellite-build-member> --role=roles/artifactregistry.reader --condition=None --account=<selected-account> --format=none
```
<!-- owner-excerpt:end satellite-setup-plan-change -->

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

<!-- owner-excerpt:start service-networking-config -->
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
<!-- owner-excerpt:end service-networking-config -->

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

<!-- owner-excerpt:start service-subnet-apply -->
```sh
PROJECT=example-network-development
OPERATOR=you@example.com
printf 'Parent (organizations/<id> or folders/<id>): '; read -r PROJECT_PARENT
printf 'Billing account id: '; read -r BILLING_ACCOUNT
printf 'Service subnet range (a private /26 or larger): '; read -r RANGE
"$(npm root)/.bin/blossm" project setup -e development --for <procedure> --project "$PROJECT" --account "$OPERATOR" --parent "$PROJECT_PARENT" --billing-account "$BILLING_ACCOUNT" --apply --adopt "$PROJECT" --service-subnet-range "$RANGE"
```
<!-- owner-excerpt:end service-subnet-apply -->

It must be a private range of `/26` or larger that nothing in the project uses: setup reads every subnet and reserved range first, and makes no subnet over one that overlaps. The same list is read every time after: a service subnet or a private services range that overlaps any other range in the project, primary, secondary or set apart for a service, is in `DRIFT`. The range is never printed or written anywhere. The instance is billed from the moment it is made, so setup shows what it would make and makes it only once you type `CREATE blossm-cache IN <project>` at a terminal.

Setup never deletes, updates, forces or replaces anything, and never reads what a secret holds. A thing that is there and is not as it would have made it is in `DRIFT`, and nothing is changed until you have dealt with it. A run that is interrupted is run again: it makes only what is left. What the two secrets hold is `EXTERNAL` in every later run, since only a service that connects with them shows they are right. No address, range, certificate, AUTH string or member appears in a row, a plan, a log or an error.

### What a deployment does

Before a deployment changes anything, with `redis: true` it reads the same rows, and refuses with the row that is not ready and `Run "$(npm root)/.bin/blossm" project setup --apply`. With the switch on a deployment that names no account is refused: `"$(npm root)/.bin/blossm" command deploy -e development --account "$OPERATOR"`. The account `--account` names is who the whole deployment is done as: what is read, the runtime identity it describes, makes and grants on, and the build it submits. One deployment never reads as one account and changes as another. A build that only tests reads nothing.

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

<!-- owner-excerpt:start redis-off-roles -->
```sh
for ROLE in roles/run.viewer roles/secretmanager.admin roles/redis.admin; do
  gcloud projects add-iam-policy-binding <PROJECT_ID> \
    --member="user:<YOUR_ACCOUNT>" --role="$ROLE" --condition=None
done
```
<!-- owner-excerpt:end redis-off-roles -->

A new grant can take a minute or two to work. Then, in this order:

1. Set `redis: false` and keep the block. The block is what makes a deployment unbind the variables and what makes `blossm project check` look for what is left: removing it now would hide all of it.
2. Deploy again each procedure that was attached, the six kinds, each with `--account <YOUR_ACCOUNT>`. `redis: false` changes new revisions only.
3. See that no old revision of any of them still receives traffic. For each service, this shows only the newest revision, at 100 percent, with no tag on an older one:

   <!-- owner-excerpt:start redis-off-traffic -->
   ```sh
   gcloud run services describe <service> --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='value(status.traffic)'
   ```
   <!-- owner-excerpt:end redis-off-traffic -->

4. Run `"$(npm root)/.bin/blossm" project check -e <env> --for <procedure> --account <YOUR_ACCOUNT>` for each of them. For every `access of <procedure> to Redis secret <secret>` row that is `EXTERNAL`, remove the role from that procedure's runtime identity, the account under `runtimeServiceAccounts` in its **blossm.yaml**:

   <!-- owner-excerpt:start redis-off-unbind -->
   ```sh
   gcloud secrets remove-iam-policy-binding <secret> --member=serviceAccount:<runtime-identity> --role=roles/secretmanager.secretAccessor --condition=None --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   ```
   <!-- owner-excerpt:end redis-off-unbind -->

   A row that is `READY` with `no unconditional binding given by a deployment remains` has nothing of a deployment's left. A binding under a condition is not a deployment's, is not looked for and is left to whoever made it.

5. Delete what may still be billed. With the block there and the switch off, `blossm project check` and `blossm project setup` read the instance and the two secrets, and say `RETAINED RESOURCES MAY STILL BILL` while any is there:

   <!-- owner-excerpt:start redis-off-delete -->
   ```sh
   gcloud redis instances delete blossm-cache --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   gcloud secrets delete blossm-redis-connection --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   gcloud secrets delete blossm-redis-auth --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   ```
   <!-- owner-excerpt:end redis-off-delete -->

6. Run `blossm project check` once more for every procedure. Only when it shows every access row and every retained row `READY`, and `fixedEgress` is off too, remove the block, if you want it gone. Removing the block opts out of all of the above: nothing of the cache is read, reported or unbound after that. It is the last step, never an earlier one.
7. Have the three roles taken away again: the same loop with `remove-iam-policy-binding`.

## Fixed outbound

With `fixedEgress: true`, the eight kinds named under [What a deployment does](#what-a-deployment-does-1), where a procedure names no network of its own, leave for the internet from one regional address the project keeps, so another party can allow that one address.

<!-- owner-excerpt:start fixed-egress-config -->
```yaml
          serviceNetworking:
            redis: false
            fixedEgress: true
```
<!-- owner-excerpt:end fixed-egress-config -->

### What setup makes

After the shared part and after anything of the cache's, in this order, reading the project again after each:

1. The APIs `compute` and `redis`, the read roles above, the network and its subnet, as for the cache. The account that applies needs `roles/compute.networkAdmin`.
2. The router `blossm-egress` on `blossm-services` in the region.
3. The regional address `blossm-egress`, Premium tier. It is billed from the moment it is reserved, so setup makes it only once you type `CREATE blossm-egress IN <project>` at a terminal.
4. The Cloud NAT `blossm-egress` on that router: manual addresses, that address alone, every range of the subnet, 64 ports per instance at least.

Setup also reads the network's default route to the internet, which comes with the network and is never made: none, or another default route taken before it, is `DRIFT`. Another Public NAT on the network that already translates the subnet, a router on another network, a NAT with another address, an address in the Standard tier or in use by anything but the router are `DRIFT` before the address is reserved. Logging on the NAT or more ports are yours and only `EXTERNAL`. Whether a service is seen leaving by the address stays `EXTERNAL`: only a deployed service shows it. Setup never prints the address. To learn it:

<!-- owner-excerpt:start fixed-egress-address -->
```sh
gcloud compute addresses describe blossm-egress --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='value(address)'
```
<!-- owner-excerpt:end fixed-egress-address -->

### What a deployment does

A deployment reads the same rows first, as for the cache, and refuses where one is not ready. Then eight kinds of procedure are deployed onto `blossm-services` with `--vpc-egress=all-traffic`, and leave for the internet by the address: `command`, `fact`, `projection`, `job`, `view-composite`, `command-gateway`, `fact-gateway` and `view-gateway`. Only the six kinds that use the cache, and only with `redis: true`, carry the tag `blossm-redis` and its two secrets; every other is deployed with `--clear-network-tags`.

The two stores, `event-store` and `view-store`, never leave by the address: sending all of a service's traffic into a network conflicts with the public-IP Cloud SQL connection a store reaches PostgreSQL by. A store is deployed as it is with the switch off: on no network, or on its own `vpcEgress`.

A procedure that names a network of its own under `vpcEgress` keeps it, with only its private traffic sent through it, and does not leave by the address. A procedure on `blossm-services`, through either switch, is in the default region of **config.yaml**, where setup made the network: one whose **blossm.yaml** names another `region` is refused before anything is built, named by where it is.

### Turning it off

As with the cache, every command below runs as one operator account, `<YOUR_ACCOUNT>`, in `<PROJECT_ID>`. It needs two roles for the length of this, `roles/run.viewer` and `roles/compute.networkAdmin`, granted first by the project's administrator, `<ADMIN_ACCOUNT>`:

<!-- owner-excerpt:start fixed-egress-off-roles -->
```sh
for ROLE in roles/run.viewer roles/compute.networkAdmin; do
  gcloud projects add-iam-policy-binding <PROJECT_ID> \
    --member="user:<YOUR_ACCOUNT>" --role="$ROLE" --condition=None \
    --account=<ADMIN_ACCOUNT>
done
```
<!-- owner-excerpt:end fixed-egress-off-roles -->

Then, in this order:

1. Set `fixedEgress: false` and keep the block, which is what makes check look for what is left.
2. Deploy again every procedure of the eight kinds, each with `--account <YOUR_ACCOUNT>`.
3. See, as for the cache, that no old revision of any of them still receives traffic:

   <!-- owner-excerpt:start fixed-egress-off-traffic -->
   ```sh
   gcloud run services describe <service> --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT> --format='value(status.traffic)'
   ```
   <!-- owner-excerpt:end fixed-egress-off-traffic -->

4. Blossm cannot prove that setup made the NAT and the address rather than finding them there, or that nothing outside Blossm depends on them. Delete them only if you know both, because you made this network for Blossm and put nothing else on it. Otherwise keep them and keep the block, skip step 5, and check goes on reporting them as retained and billed.

5. Delete the NAT, then release the address. Stop there: the router `blossm-egress` is free, may hold what others have put on it, and stays.

   <!-- owner-excerpt:start fixed-egress-off-delete -->
   ```sh
   gcloud compute routers nats delete blossm-egress --router=blossm-egress --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   gcloud compute addresses delete blossm-egress --region=<region> --project=<PROJECT_ID> --account=<YOUR_ACCOUNT>
   ```
   <!-- owner-excerpt:end fixed-egress-off-delete -->

6. Run `"$(npm root)/.bin/blossm" project check -e <env> --for <procedure> --project <PROJECT_ID> --account <YOUR_ACCOUNT>`. With the switch off it reads only the address and the NAT, and says `RETAINED RESOURCES MAY STILL BILL` while either is there. Remove the block only when both switches are off and every row is `READY`.
7. Have the administrator take the two roles away again: the same loop with `remove-iam-policy-binding`, as `<ADMIN_ACCOUNT>`.

Turning either switch off leaves the other as it was: the network, subnet and anything the other switch made are untouched.

### What is assumed about gcloud here

None of this has been run against a real project. Every command and every answer was held against a stand-in for gcloud. A first real run shows whether each read answers in the form taken here, whether the private services connection is ready when its command returns, whether the instance says its persistence is off, whether a service connects over TLS with what the secrets hold, whether the router, address and NAT read in the forms taken here, and whether a service's outbound traffic is seen from the address. Setup records nothing of what it made, so whether it made the NAT and the address, or took ones it found, cannot be told afterwards; nor can it tell whether anything outside Blossm depends on them. Turning fixed outbound off leaves that to whoever knows the network.

# Running a deployed network

`blossm project setup` makes what a first deployment needs of the project, with three exceptions that are not its to make: a key a procedure declares to `encrypt` or `decrypt`, which the operator makes; the key of each stored secret, which `blossm secret create` makes with the secret; and the database logins, which are the operator's SQL, as [The logins are yours](#the-logins-are-yours) says. `blossm project check` reports such a key as `MISSING` until it is there, and the logins as `EXTERNAL`. What follows is what deployments then make and keep, and the parts an operator still makes or looks after by hand.

## Gateway load balancer

Put your public gateways behind a load balancer with a rate limit. Without this step nothing limits how fast a client can call a gateway. Each gateway's deployment then adds itself to the load balancer; this step creates the shared parts once. Expect roughly $25 to $30 a month per environment at low traffic.

1. In the environment's project, enable the **Compute Engine API** and the **Certificate Manager API**.

2. Create the shared parts. `gateways` is the name used throughout; replace `PROJECT` with the project id.

    <!-- owner-excerpt:start load-balancer-shared-parts -->
    ```sh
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
    <!-- owner-excerpt:end load-balancer-shared-parts -->

    The rule allows each client address 300 requests a minute to each gateway, counted separately per gateway, and answers 429 beyond that. Change the two threshold numbers to suit your traffic. `gateways-default` has no backends on purpose: it answers hostnames that no gateway owns.

3. Read the address, and name the load balancer in your **config.yaml**:

    <!-- owner-excerpt:start load-balancer-address -->
    ```sh
    gcloud compute addresses describe gateways --global --project=PROJECT --format="value(address)"
    ```
    <!-- owner-excerpt:end load-balancer-address -->

    <!-- owner-excerpt:start load-balancer-config -->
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
    <!-- owner-excerpt:end load-balancer-config -->

4. Let the build identity add gateways to the load balancer. It needs to create network endpoint groups and backend services, edit the url map, use the security policy (`compute.securityPolicies.use`, `compute.backendServices.setSecurityPolicy`), and create Certificate Manager certificates and map entries. **Compute Load Balancer Admin** (`roles/compute.loadBalancerAdmin`) and **Certificate Manager Editor** (`roles/certificatemanager.editor`) are expected to cover these; confirm what each holds with `gcloud iam roles describe` before granting. `blossm project setup` does not give them: with the load balancer named, it lets them stand, and `blossm project check` reports them in the row `build identity adds to the load balancer`, `READY` once both are held.

5. Repeat steps 1 to 4 for each environment's project.

Gateways deployed after this are reachable from the internet only through the load balancer. A gateway's certificate is issued a few minutes after its first deployment.

A gateway that was already deployed without a load balancer keeps its Cloud Run domain mapping and its `CNAME` record. Remove both before redeploying it: its build cannot create the `A` record while the `CNAME` exists. See the [build generator's guide](packages/cli/utils/merge_cli_template/README.md#gateways-behind-a-load-balancer) for what each deployment adds.

**Public gateways and domain restricted sharing.** Command, fact and view gateways are the only public services. They are deployed with Cloud Run's invoker check turned off for that one service, not with an `allUsers` binding, so they work in organizations that enforce domain restricted sharing (`constraints/iam.allowedPolicyMemberDomains`, the default for organizations created since 2024). No organization policy change is needed. See [Private and public stores](packages/cli/utils/merge_cli_template/README.md#private-and-public-stores).

## Task queues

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

## Event subscriptions

An event store publishes a notice of each event it saves to the Pub/Sub topic `<action>.<domain>.<service>`. A procedure that declares `events` in its **blossm.yaml** gets one push subscription per action when it is deployed:

<!-- owner-excerpt:start event-subscription-config -->
```yaml
events:
  - domain: challenge
    service: core
    actions:
      - issue
      - answer
```
<!-- owner-excerpt:end event-subscription-config -->

A projection declares the events it projects this way. A command can declare the same block, unchanged, to also be run once for each such event that is saved; see the README of `@blossm/command-event` for how its **main.js** is written. Each deployment creates its own subscriptions and grants, so there is no command to run per procedure.

Every subscription pushes as the push identity `cloud-run-pubsub-invoker`, which `blossm project setup` makes, and each deployment lets it invoke that one service.

A projection's and a command's subscriptions are delivered the same way. A projection is pushed at its service's address, a command at a route of its own:

| Setting | Every push subscription |
| --- | --- |
| Route | For a command, `/_events/<action>.<domain>.<service>` on its own service. For a projection, the service's address. |
| Acknowledgement deadline | 600 seconds, the longest Pub/Sub allows. A command's `timeout` may not be longer, and its build is refused if it is. |
| Retry | After 10 seconds at first, 600 at most. |
| Dead letters | After about 20 failed attempts the notice is moved to the topic `event-dead-letters`. Pub/Sub counts attempts as best it can, so it may be a few fewer or more. |
| Retention | 7 days. |
| Expiry | Never. |

A redeploy sets the acknowledgement deadline, retry, dead letters, retention and expiry again on a subscription that is already there, so one made by an earlier version is brought up to date. The push identity, the audience of its token and the subscription's labels are set only when it is made, and a redeploy leaves them as they are. It never moves a subscription to another topic or address: the build stops instead.

A command's events must come from PostgreSQL event stores in the same workspace.

### Dead letters

Each project has one topic named `event-dead-letters` and one pull subscription of the same name, created by the first deployment of a projection or of a command that runs on events. A notice lands there when a command or a projection could not finish its work in about 20 attempts. The dead letter is kept for 31 days, the longest Pub/Sub keeps a message, and then dropped, so look and send again within that time. Nothing alerts you that one has arrived yet; that comes with a later change. The event itself stays in its store whatever happens, and the notice says which one. A notice holds the event's hash, root, action, domain, service and network and the time it was saved, never its payload.

The account you run these steps as needs two roles on the project, which an account that only deploys does not have: `roles/pubsub.subscriber` to pull and acknowledge a dead letter, and `roles/pubsub.publisher` to send its notice again. Without them the commands below answer `IAM_PERMISSION_DENIED`. Grant them for the length of the recovery and take them away after:

<!-- owner-excerpt:start dead-letter-roles -->
```sh
for ROLE in roles/pubsub.subscriber roles/pubsub.publisher; do
  gcloud projects add-iam-policy-binding <PROJECT_ID> \
    --member="user:<YOUR_ACCOUNT>" --role="$ROLE" --condition=None
done
```
<!-- owner-excerpt:end dead-letter-roles -->

A new grant can take a minute or two to work. When you are done, run the same loop with `remove-iam-policy-binding`.

To look at what is there, without removing anything:

<!-- owner-excerpt:start dead-letter-pull -->
```sh
gcloud pubsub subscriptions pull event-dead-letters \
  --project=<PROJECT_ID> --limit=10 --format=json > dead-letters.json
```
<!-- owner-excerpt:end dead-letter-pull -->

Each entry has an `ackId` and a `message`. `message.data` is the notice as it was first published, encoded in base64, and `message.attributes.CloudPubSubDeadLetterSourceSubscription` names the subscription of the command or projection that failed. To read the first notice:

<!-- owner-excerpt:start dead-letter-read -->
```sh
jq -r '.[0].message.data' dead-letters.json | base64 --decode > notice.json
cat notice.json
```
<!-- owner-excerpt:end dead-letter-read -->

Find the cause in that command's logs, where each failure is logged with the event's hash, and fix it. Then send the notice again and, only once that has succeeded, remove the dead letter. The first command publishes the same bytes to the topic they first went to, and `&&` runs the second only if the first succeeded:

<!-- owner-excerpt:start dead-letter-resend -->
```sh
gcloud pubsub topics publish \
  "$(jq -r '"\(.action).\(.domain).\(.service)"' notice.json)" \
  --project=<PROJECT_ID> --message="$(cat notice.json)" \
&& gcloud pubsub subscriptions ack event-dead-letters \
  --project=<PROJECT_ID> --ack-ids="$(jq -r '.[0].ackId' dead-letters.json)"
```
<!-- owner-excerpt:end dead-letter-resend -->

Do the two in this order and never the other way round: a notice acknowledged before it is published again is gone if the publish fails. An `ackId` is good for 600 seconds after the pull; pull again if it has lapsed. The notice goes to every subscriber of that topic again, which is safe: a command that already finished the work answers without redoing it, and a projection rebuilds the same view. If the cause is not fixed, the notice comes back to the dead letters after about another 20 attempts.

A projection's dead letter can also be put right without its notice: fix the cause, replay the projection, wait for its queues to empty, check the view, and then acknowledge the dead letter. A replay rebuilds the view. It does not send again what the projection pushed to connected clients.

Email addresses, codes, tokens and other personal or secret values never go into a log line, a label, a notice or the event that records a command's completion. A command that needs such a value reads it from the stored event, encrypted there if it is secret, and refers to the event by its hash everywhere else.

# Runtime policy

This section is for working on Toolbox itself: its `npm` commands run from the root of a Toolbox checkout, not from a network.

Toolbox development and generated services use the supported Node LTS runtime
pinned in [the runtime owner](packages/cli/utils/merge_cli_template/runtime.js).
The same module owns immutable Node, MongoDB and Docker CLI image references;
generated builds use the Docker Compose plugin instead of retired Compose v1.
After reviewing a runtime/image update, run `npm run runtime:sync` to update the
checked copies, then `npm run runtime:check` and `npm run test:runtime`. Update image
digests deliberately after verifying their official registry manifests.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the Lerna test and explicit release
workflow, frozen installs, scoped checks and npm publication verification.

EVM helpers live under `packages/onchain/evm/`: HTTP clients, the trusted-forwarder
ABI and Juicebox V6 addresses, and local ERC-2771 signing. Each package README
documents its inputs and pinned provenance. Signing returns execute calldata for
the caller to submit.

----

# TODOs 

#### Organizational

- [x] Start documentation for Blossm. 
- [ ] Add an "examples" top level directory with a bunch of examples of what each procedure can do, from simple cases to more complex ones. 
- [ ] Add documentation about adding a permission once a subscription has been made. 
- [ ] Add a hello world application that is included with `blossm init`. 
- [ ] Create richer docs with more specifics about the inputs and expected outputs of certin procedure functions. 

#### Code

- [ ] Pull out GCP functionality from the `cli` directory into an `adapters` directory to make it easy to implement Blossm on other prociders.
- [ ] Pull out `//cli/src/projection/deploy/src/index` into `//procedures/projection` and write tests for it.
- [ ] Resolve leftover `TODO`s in the codebase.
- [ ] Create gRPC interfaces for each procedure.


#### Design

- [ ] Implement a landing page website for Blossm.
- [ ] Implement a documentation website to accommodate rich implementation guidelines.
