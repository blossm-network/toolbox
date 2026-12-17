import {
  baseline,
  fixed,
  networkSlice,
  serviceNetworkingOf,
} from "@blossm/gcp-project-contract";
import { runner } from "@blossm/robo-say";

import reader from "./gcloud.js";
import { table, toldOnce } from "./check/rows.js";

// What a deployment to a project reads before it changes anything there,
// where config.yaml has a switch of the service network on: the same rows
// `blossm project check` reads of the network the services share, the
// cache and fixed outbound, but for what an off switch may have left. It
// only reads. A row that is not READY refuses the deployment, by what it is
// called and nothing it holds, but for those that wait on what only a
// running service, or a person, shows. With both switches off or no
// switches at all, nothing is read. Every read names the account it is made as, as the reads of
// `blossm project check` and `blossm project setup` do: `account` is the
// one `--account` gives the deployment, and with none nothing is read as
// whichever account gcloud happens to be set to. `run` stands in for
// gcloud in tests.
export default async ({ config, env, account, run, sleep }) => {
  const networking = serviceNetworkingOf(config, env);
  if (!networking?.redis && !networking?.fixedEgress) return;
  const on = networking.fixedEgress
    ? networking.redis
      ? "the Redis and fixed outbound switches"
      : "the fixed outbound switch"
    : "the Redis switch";
  if (typeof account != "string" || !account)
    throw new Error(
      `Nothing was deployed: config.yaml has ${on} on, so the project is read first, and no account was named to read it as. Deploy with --account <operator>.`,
    );
  const gcp = config.vendors.cloud.gcp;
  const project = gcp.projects[env];
  const { read, shown } = reader({
    projects: [project],
    account,
    ...(run && { run }),
    ...(sleep && { sleep }),
  });
  const report = table({ project, read, shown });
  const known = fixed({ project, region: gcp.defaults.region });
  const facts = {
    ...known,
    build: gcp.buildServiceAccounts?.[env] ?? known.build,
    projectNumber: gcp.computeUrlIds?.[env],
  };
  const services = await read(baseline.rows.apis.read(facts));
  // What the operator holds to read these is shown by the reads themselves.
  // Nor what an off switch may have left, which is a person's to remove
  // and never holds a deployment back.
  const {
    rows: { operatorNetworkRoles: _, ...rows },
    waits,
    audits,
  } = networkSlice(networking);
  for (const row of Object.values(rows).filter(
    ({ id }) => !audits.includes(id),
  ))
    await toldOnce(
      report,
      row,
      facts,
      services,
      "the project's APIs could not be read",
    );
  const failing = report.rows.filter(
    ({ id, status }) =>
      status != "READY" && !(status == "EXTERNAL" && waits.includes(id)),
  );
  if (failing.length)
    throw new Error(
      `Nothing was deployed: config.yaml has ${on} on, and the project is not ready for it. ${failing
        .map(({ what, status, detail }) => `${what} is ${status}: ${detail}`)
        .join("; ")}. Run ${runner} project setup --apply, then deploy again.`,
    );
};
