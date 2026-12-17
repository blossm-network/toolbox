# Tests and releases

Use the supported Node runtime selected by `.nvmrc` and Yarn Classic 1.22.22.
The root `packageManager` and committed `yarn.lock` record the workspace tool
and dependency resolution. `yarn install --frozen-lockfile` installs and links
workspace packages. `yarn bootstrap` is an alias for that installation; modern
Lerna delegates package installation and linking to the package manager.

## Verification

```sh
yarn runtime:check
yarn lint
yarn test
```

`yarn workspace:check` also verifies every internal range selects its local source;
registry fallback cannot silently replace a reviewed workspace package.
`yarn check-packages` runs runtime, workspace, lint and test checks. Tests include root tooling regressions and
package scripts through Lerna, with two packages running concurrently. Test
results are not cached. A successful placeholder script is not test coverage.
Root tooling checks prove that Lerna propagates a package failure even when
`--no-bail` allows other packages to finish. They also check every tracked
Markdown file's local links, inline or by reference, that every reference
use names a defined label, and its ATX and Setext heading anchors
(`node tools/docs.js`). It is a line reader, not a CommonMark parser, and
reads these forms only: fenced code opened by three or more backticks or
tildes at any indentation, so a run of backticks in four-space indented
code is read as a fence; inline code spans within one line; reference
definitions with their destination on the label's line or the next; and
`[text][label]` or `[label][]` uses. Shortcut references and indented code
blocks are not read. The same check holds the regions
another guide quotes by id: each opens with a whole line
`<!-- owner-excerpt:start <id> -->` and closes with
`<!-- owner-excerpt:end <id> -->`, outside fenced code, with no region inside
another and each id once in the repository. A further check runs the CLI the way the README's
own excerpts type it, `"$(yarn --silent bin blossm)"`: in the folder it is
typed in, at the project, the network and a folder inside it, and
failing rather than running a global `blossm` or a package script when the
project has none installed.

Ordinary tests include loopback HTTP listeners. View-store MongoDB cases are
skipped unless `BLOSSM_TEST_MONGODB_URI` is set; event-store database cases
use the separate `test:integration` script. A passing default run does not
establish live database coverage.

For a focused package run:

```sh
yarn lerna run test --scope @blossm/mongodb-database --stream --concurrency 2
```

For a temporary exclusion while a package is explicitly deferred:

```sh
yarn lerna run test --ignore @blossm/relayr --stream --concurrency 2
```

The default modern Lerna runner uses the workspace package manager. Its legacy
`--npm-client` override is unsupported by the Nx runner. For direct execution,
the installed entrypoint is `node node_modules/lerna/dist/cli.js`. Keep Node's
selected `bin` directory on PATH so package subprocesses use the same runtime.

`yarn format` applies Prettier formatting. Lint is read-only; the pre-commit hook
uses lint-staged for changed JavaScript and Prettier for JSON. CI can set
`HUSKY=0` to skip installing local Git hooks. Do not bypass failed tests or
replace a meaningful failure with an exit-zero placeholder.

## Dependency and runtime updates

Update the owning manifest deliberately, run `yarn install` to resolve and
review `yarn.lock`, then verify a frozen install and the affected tests. A
patched direct dependency does not guarantee that nested older copies are gone;
inspect the final graph. Test consumers outside workspace hoisting when imports
or published package contracts change.

Runtime images and Node versions have one owner at
`packages/cli/utils/merge_cli_template/runtime.js`. After reviewing official image
versions and digests, `yarn runtime:sync` updates the checked engine, Dockerfile,
CI and `.nvmrc` copies; `yarn runtime:check` rejects drift.

## Generated-build release

What a generated build installs is owned by the CLI. Each kind's
`packages/cli/blossm/src/<kind>/deploy/src/base_config.json`, or a store's
`<kind>/<store>/deploy/src/base_config.json`, names its direct packages at
exact versions. Its `@blossm` packages are at their workspace versions.
Third-party versions are chosen by hand and changed only on purpose. The lock
each of the 12 kinds and stores starts from, and the HTTP stand-in's lock for
`merge_cli_template/template/http_dependency/package.json`, are in
`packages/cli/blossm/src/build_release/locks`, named by `release.json`.

After changing a base manifest, the stand-in's manifest or a workspace
version, run `node tools/generated_build_release.js --write`. It sets each
base manifest's `@blossm` versions to the workspace's, then resolves every lock
with Yarn 1.22.22 against `registry.yarnpkg.com` in a home of its own, with
install scripts off. Review the lock changes like any dependency update. Run
without `--write`, it reads the committed release offline and fails on a
version that is not exact, an `@blossm` version that is not the workspace's, a
lock missing a direct package, an entry not from the registry or without
integrity, or a `release.json` that does not match. `yarn test:tooling` runs
that check. `--write` resolves every lock twice, each from nothing, and
writes them only if both are the same.

A release writes them with `--release` instead, which the root `version`
script runs once `lerna version` has written the new versions, before it
commits:

1. The release plan is every published package whose version differs from
   the last commit's, each of which the npm registry must answer it does
   not have.
2. `npm pack` packs them into `.release-bundle/`, never committed: each
   archive, and `bundle.json` recording its name, version, file and
   integrity. No `gitHead` and no copied `LICENSE` are added. A bundle
   already there is kept only if it holds the same archives.
3. The base manifests take the new versions, and every lock is resolved
   through a local registry stand-in (`tools/registry_stand_in.js`) that
   serves the bundle's archives and passes everything else through to the
   npm registry. Each lock is committed with the canonical
   `registry.yarnpkg.com` URL and the bundle archive's integrity: what the
   registry serves once those archives are published.
4. `release.json` takes the CLI's new version, and what was written is
   staged for the version commit.
5. A package holding what steps 3 and 4 write, as the CLI holds the locks
   and `release.json`, is packed into the bundle only after they are
   written, so its archive carries them. No lock names such a package.

The candidate gate then runs on the bundle (`--bundle .release-bundle`),
and only that bundle is published. Every bundled archive is gated: one the
CLI or a generated build installs is a candidate this checkout must pack to
byte for byte; any other is installed from its bundled archive alone,
beside this run's archives, and the import graph of a module importing it
is judged as a build's is. It is not run: such a package can be a program
that needs its own environment to load, as the HTTP stand-in does. A
record no gate covers fails the run. `blossm lock` never resolves through a
bundle: it reads the registry alone.

## Archive-consumer gate

`yarn check-packages` tests the workspace, where every `@blossm` package is
a link to its source. The archive gate tests what an operator and a build
get from the archives instead:

```sh
yarn check:archives:candidate
yarn check:archives:registry
```

Candidate mode packs the closure a release would publish with `npm pack`:
the CLI, every package a generated base manifest names, and their workspace
dependencies, found from the filesystem, and proves each archive's own
manifest names its package and version. It fails if packing changes the
checkout. The consumer installs the CLI and its `@blossm` packages from
these archives only. Each generated build is then installed in two lanes,
each in its own copy, and the generated build itself must stay byte for byte
as it was:

- **Frozen.** The build's own step, which must be exactly
  `yarn install --frozen-lockfile --non-interactive`, on its untouched
  manifest. Every `@blossm` entry of its lock, and of the HTTP stand-in's,
  is one source. A version the registry publishes must be locked with the
  integrity the registry publishes, and installs from the registry. A
  version the registry answers it does not have must be in the release
  bundle (`--bundle <dir>`, none unless given), and the bundle's archive,
  which this checkout must pack to again byte for byte, must have the
  integrity the lock names. Only that entry's `resolved` URL is pointed at the archive,
  in the copy installed. A bundled version already published with the same
  integrity is a published one; with another, it fails. Anything else, or
  a registry lookup that fails, fails the run. The copy installed must
  differ from the committed lock only in those URLs, the install must leave
  it and the manifest unchanged, and the lock must keep every entry of the
  CLI release's lock. The report gives, per build, `lock` with these facts
  and the count of entries from archives and from the registry.
- **Overlay.** The copy's manifest gets Yarn `resolutions` naming this
  run's archive of every workspace package, and Yarn runs without
  `--frozen-lockfile`, so the copy's lock may change. Every `@blossm` entry
  must then come from this run's archives. This proves the workspace's
  unversioned changes install and run together, not the committed locks;
  the report keeps it apart under `overlay`.

Both lanes go through every check below. Registry mode
installs the published `@blossm/cli` through Yarn's registry path, by
default the version `packages/cli/blossm/package.json` names
(`--version <v>` for another), compares the archive npm fetches and the Yarn lock with
the registry's integrity, and installs each build in the frozen lane alone,
with no bundle: every `@blossm` entry of the untouched committed locks must
be published with the integrity it is locked with. It fails if any `@blossm` lock entry, the consumer's or a
build's, resolved anywhere but the registry's own archive of that package
and version. At the workspace's own CLI version, every locked `@blossm`
package must be the version its workspace manifest names. `--registry <url>`
reads another registry, such as the local stand-in, in place of the
canonical one: the installed copies of the locks point their canonical URLs
at it, and nothing else changes.

Both install the CLI into a consumer outside the workspace, in a fresh
temporary directory with an empty home, their own npm and Yarn caches, and
an environment holding no credential. PATH holds only Node, Yarn Classic at
the root `packageManager` version and a recording `gcloud` that answers from
the CLI's project stand-in and copies a submitted build instead of sending
it. Nothing reaches a cloud provider. Each mode then:

- initializes a core and a satellite and compares config.yaml with the
  installed CLI's own init fixtures;
- runs `blossm project check` and `blossm project setup --plan` for both,
  in the sandbox; each must give its rows and verdict, read the stand-in
  project and leave it unchanged;
- generates every kind by `deploy --dry-run` from its `blossm <kind> init`
  scaffold, every procedure the core's and the satellite's `blossm init`
  writes, and both stores again on MongoDB; each store build must reach
  exactly its backend's packages;
- installs each build with its lane's Yarn step, in a directory with no
  `node_modules` above it, and resolves every import of what the build runs;
- reads each module with a JavaScript parser, so a comment is never an
  import; a module that does not parse fails, as does any `require()` or
  `createRequire` and any extensionless module in the build or a `@blossm`
  package, since none is generated today;
- judges both targets of an import that chooses between two literal paths,
  as a store chooses its local or cloud clients, and a procedure's optional
  file, named by a literal `new URL(..., import.meta.url)`, wherever it is
  present; the shared optional loader is trusted only where it is imported
  by default and called directly with such a URL, and a test's `filename`
  only as the module's one `const` URL; it fails any other import whose
  target no literal names, and any alias, re-export or rebinding of those;
- fails an unresolved import, an installed package that imports what its
  manifest does not declare (judged by the package the target belongs to,
  whether named, reached by relative path or by a `#` alias), a `@blossm`
  package from outside the build's own `node_modules`, or one whose
  manifest names another package than its path. The generated manifest's own declarations are
  the generator's tests' to prove;
- runs the build's own unit-test steps from `build.yaml` with the network
  denied, failing on any that fails;
- imports each entrypoint, and in a separate process every target of a
  choosing import, with every outbound connection and name lookup refused,
  failing on any error other than a refusal (an aggregate only when every
  member is one), on a choosing-import target that never settles, on an
  entrypoint left waiting without a refusal of its own, and unless a start
  reaches for the network exactly as often as recorded for its kind;
- requires the exact sets of scaffolds, starters, MongoDB stores, Redis
  consumers and gateways the gate records;
- proves the six Redis-consuming kinds, read from the installed
  `@blossm/gcp-project-contract` in the sandbox, reach the node token, connection token and
  Redis packages, and the three gateways the permissions package.

It prints a report of versions, file counts, dependency results and
integrity comparisons; `--report <file>` keeps it. A build file that
nothing the build runs reaches is not judged: the report lists its
unresolved literal imports under `unusedUnresolved`. Without a bundle, as
in CI, the frozen lane installs every
`@blossm` package from the registry at its committed integrity: it proves
the committed locks, and the overlay proves the workspace's changes.

When each mode runs in a release, and what its failure means, is the
release order under [Versions and publishing](#versions-and-publishing).

## Versions and publishing

Release commands remain explicit:

```sh
yarn patch
yarn minor
yarn major
yarn release:publish
```

Lerna versions packages independently and permits versioning on `master`.
Root version hooks run tests, pack the release, update the changelog and
push. These commands can modify versions, tags and remote Git state; they
are not verification commands.

Release order:

1. `yarn patch` (or `minor`, `major`) runs `lerna version`. After Lerna
   rewrites the versions, and before it commits and tags, the root
   `version` script packs the release bundle into `.release-bundle/`,
   writes the release locks through it (see
   [Generated-build release](#generated-build-release)) and runs the
   candidate gate on that bundle. Lerna commits the versions, the locks
   and the changelog together. Keep `.release-bundle/` until the release
   is published: it holds the only bytes the locks name.
2. `yarn release:publish` runs `node tools/publish_bundle.js`, which
   uploads exactly the bundle's archives with `npm publish <archive.tgz>`;
   nothing is packed again. Before each upload it proves the archive's own
   manifest names the recorded package and version, its SRI is the
   recorded one, and every entry for that version in the committed release
   locks has that SRI and the canonical registry URL. It uploads every
   archive first, then waits until an install finds each version: the
   packument npm and Yarn resolve from lists it and its tarball downloads,
   on npm's registry and on `registry.yarnpkg.com`. It reads every 10
   seconds for up to 20 minutes per version, since npm can take minutes
   to show one. The `dist.integrity` it finds and a downloaded tarball's
   SRI must be the recorded one. If npm answers an upload with `E409`
   (`Cannot publish over previously staged version`), an earlier upload
   of that version is still being processed: the publisher waits for it
   and proves it the same way, and never uploads it again. Any other
   upload failure stops the run.
3. Registry mode (`yarn check:archives:registry`) then runs on the
   untouched committed locks; `release:publish` chains it once every
   version installs. A release is not usable, and no procedure is built
   from it, until registry mode passes. A metadata lookup alone is not
   enough.
4. If an upload, its proof or registry mode is interrupted, or a version
   takes longer than the wait to show, run `yarn release:publish` again.
   A version the registry already has, or is still processing, is not
   uploaded again; it passes only once its integrity and downloaded
   tarball are proven to be the bundle's, and a version published with
   other bytes stops the run. Never pack or bump again to retry.

If either mode finds a missing file or dependency, fix it in its own package
PR; publishing the fix needs release authorization.

Only publish with release authorization after reviewing exactly which package
names, versions and packed files are selected. Use a clean checkout containing
only approved packages: untracked workspace manifests can be discovered too.
Keep deferred WIP outside that checkout. Verify npm identity, organization
access, registry and account 2FA before starting. Do not place tokens in source,
command arguments, documentation or captured logs. If modern npm needs browser
approval, complete that existing authorization flow rather than disabling 2FA.

The owner publishes from the release commit's clean checkout, with the
`.release-bundle/` its `yarn patch` (or `minor`, `major`) wrote, using
security-key browser authentication and an explicit scope:

```sh
npm login --scope=@blossm --auth-type=web --registry=https://registry.npmjs.org/
npm_config_scope=@blossm yarn release:publish
```

Run `release:publish` in an interactive terminal. npm asks for web 2FA
approval of each upload and, without a terminal, fails at once with
`EOTP`. Open the link npm prints and approve; the approval page's option
to skip approval for 5 minutes covers the following uploads, which the
publisher makes one after another before it waits for any. Authentication
retries do not require another version bump: rerun `yarn release:publish`.

After publication, check the `latest` tag of each published package;
`release:publish` has proven each version's integrity and registry mode its
use. CI verification must not silently serve as release authorization.
