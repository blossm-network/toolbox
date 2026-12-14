import { names, serviceAccount } from "@blossm/gcp-project-contract";

// What a new procedure's blossm.yaml ends with: the identity it alone runs
// as in each environment, named from where it is in its workspace. `blossm
// init` and every `blossm <procedure> init` write it through here, so a
// procedure made later is named as the starter's are. `at` is its folder from
// the workspace's root, and `projects` is config.yaml's project for each
// environment.
export default ({ at, projects }) => `
# The identity this procedure alone runs as. Its first deployment makes it.
runtimeServiceAccounts:
${Object.entries(projects)
  .map(
    ([env, project]) =>
      `  ${env}: ${serviceAccount(names.runtimeIdentity(at), project)}`,
  )
  .join("\n")}
`;
