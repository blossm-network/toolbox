import environmentPrefix from "@blossm/cli-root-dir/environment_prefix.js";
import { identities, names, repositoryOf } from "@blossm/gcp-project-contract";

// What `blossm init` is told, held to what Google and DNS accept before
// anything is written: a name refused here would otherwise be found out by a
// failed setup or deployment, with the workspace already made around it.
const dnsName =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const projectId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const regionName = /^[a-z]+-[a-z]+[0-9]+$/;
// The names made from them, and what each kind of name may be.
const zoneName = /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const bucketName = /^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$/;
const accountId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

const refuse = (message) => {
  throw new Error(message);
};

export default (
  {
    network,
    kind,
    project,
    region,
    env,
    environmentPrefix: prefix,
    coreNetwork,
    coreRegistry,
  },
  procedures,
) => {
  const domainName = (value, flag) =>
    (typeof value == "string" && dnsName.test(value)) ||
    refuse(
      `--${flag} must be a domain name in lower case, such as example.test.`,
    );
  domainName(network, "network");
  if (typeof project != "string" || !projectId.test(project))
    refuse(
      "--project must be a Google Cloud project id: 6 to 30 lower case letters, digits and dashes, starting with a letter.",
    );
  if (typeof region != "string" || !regionName.test(region))
    refuse("--region must be a Google Cloud region, such as us-east1.");
  // The one rule for a prefix, which a deployment holds config.yaml to.
  try {
    if (typeof prefix != "string") throw new Error();
    environmentPrefix(env, { environmentPrefixes: { [env]: prefix } });
  } catch {
    refuse(
      `--environment-prefix must be what comes before the network in this environment's hostnames: DNS labels ending with a dot, such as "development.", or "" for none.`,
    );
  }

  if (kind == "satellite") {
    if (!(coreNetwork && coreRegistry))
      refuse(
        "A satellite names its core: add --core-network, and --core-registry with the core's Artifact Registry path for this environment.",
      );
    domainName(coreNetwork, "core-network");
    if (coreNetwork == network)
      refuse("--core-network is this network: that is --kind core.");
    const core = repositoryOf(coreRegistry);
    if (
      !core ||
      !regionName.test(core.location) ||
      !projectId.test(core.project) ||
      core.repository != names.repository
    )
      refuse(
        `--core-registry must be <region>-docker.pkg.dev/<project>/${names.repository}.`,
      );
  } else if (coreNetwork || coreRegistry)
    refuse("--core-network and --core-registry are for --kind satellite.");

  const domain = `${prefix}${network}`;
  for (const [what, name, allowed] of [
    ["hostname", domain, dnsName],
    ["DNS zone", names.dnsZone(domain), zoneName],
    ["source bucket", names.sourceBucket(project), bucketName],
    ["secrets bucket", names.secretsBucket(project), bucketName],
    ["roles bucket", names.rolesBucket(project), bucketName],
    ["build identity", identities.build, accountId],
    ...procedures.map((at) => [
      `runtime identity of ${at}`,
      names.runtimeIdentity(at),
      accountId,
    ]),
  ])
    if (!allowed.test(name))
      refuse(
        `The ${what} these give, ${name}, is not a name it can have: it is too long, or starts or ends with what it may not.`,
      );
};
