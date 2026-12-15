// What a `gcloud run deploy` is given for the two things Cloud Run keeps
// across deploys unless it is told otherwise: the way a service has into a
// VPC, and the secrets bound into it.

// A service has one way into a VPC or none: a procedure's own network, else
// the environment's connector. Whichever is not in use is cleared, because
// Cloud Run keeps both across deploys.
export const networkArguments = ({ vpcNetwork, vpcConnector }) =>
  vpcNetwork
    ? [
        "--clear-vpc-connector",
        `--network=${vpcNetwork.network}`,
        `--subnet=${vpcNetwork.subnet}`,
        // Only private addresses go through the network: it has no
        // route to the internet, which the service still needs.
        "--vpc-egress=private-ranges-only",
      ]
    : [
        ...(vpcConnector
          ? [`--vpc-connector=${vpcConnector}`, `--vpc-egress=all`]
          : ["--clear-vpc-connector"]),
        "--clear-network",
      ];

// Secret values are bound by Cloud Run, never written to the build.
// `secrets` is each variable with the secret and version it is bound to.
export const secretArguments = (secrets) =>
  Object.keys(secrets).length
    ? [
        `--set-secrets=${Object.entries(secrets)
          .map(([key, value]) => `${key}=${value}`)
          .join(",")}`,
      ]
    : [];
