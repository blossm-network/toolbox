Deploys a template to cloud build.

The assembled `build.yaml` is submitted with `gcloud beta builds submit`, which
runs synchronously with the caller's terminal attached. Generated builds log
with `CLOUD_LOGGING_ONLY`, and only the beta release track streams those logs,
so the operator needs the `beta` gcloud component and `roles/logging.viewer` on
the target project. A failed or interrupted submission rejects the command, and
the temporary working directory is removed either way.

A command that deploys may hand it a `preflight`, which reads what the project
must already hold and throws before a runtime identity is made or a build is
submitted, in a dry run too. It is given `config.yaml`, the environment and the
account `--account` names, and reads as that account alone. A build that only
tests (`--unit-test`) is never read for.

`--account <operator>` is who the whole deployment is done as: every `gcloud`
it runs locally (what the preflight reads, the runtime identity it describes,
makes and grants on, and the build it submits) is given that account. One
deployment never reads as one account and changes as another. With no
`--account`, each is run as whichever account gcloud is set to, which a
preflight that reads the project refuses.

`--dry-run` submits a test-only build that deploys nothing. Its result is the
test result: see the integration suite notes in `@blossm/merge-cli-template`.
