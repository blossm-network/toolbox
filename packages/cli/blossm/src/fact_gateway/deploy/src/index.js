import optionalImport from "./optional_import.js";
import gateway from "@blossm/fact-gateway";
import gcpKms from "@blossm/gcp-kms";
import verify from "@blossm/verify-access-token";
import gcpToken from "@blossm/gcp-token";
import terminatedSessionCheck from "@blossm/terminated-session-check";
import deletedSceneCheck from "@blossm/deleted-scene-check";
import revokedKeyCheck from "@blossm/key-claims/revoked.js";
import originKeyCheck from "@blossm/key-claims/origin.js";
import permissionsLookup from "@blossm/permissions-lookup";
import nodeExternalToken from "@blossm/node-external-token";
import gcpStorage from "@blossm/gcp-storage";

import routeNetwork from "./route_network.js";
import config from "./config.json" with { type: "json" };

const services = await optionalImport(
  new URL("./services.js", import.meta.url),
);

export default gateway({
  facts: config.facts.map((fact) => ({
    ...fact,
    ...(fact.network && { network: routeNetwork(fact.network) }),
  })),
  allow: config.allow,
  audience: process.env.NETWORK,
  issuer: `https://f.${process.env.CORE_NETWORK || process.env.NETWORK}`,
  internalTokenFn: gcpToken,
  nodeExternalTokenFn: nodeExternalToken,
  permissionsLookupFn: permissionsLookup({
    downloadContentsFn: () =>
      gcpStorage.downloadContents({
        bucket: process.env.GCP_ROLES_BUCKET,
      }),
  }),
  terminatedSessionCheckFn: terminatedSessionCheck,
  deletedSceneCheckFn: deletedSceneCheck,
  revokedKeyCheckFn: revokedKeyCheck,
  originKeyCheckFn: originKeyCheck,
  verifyFn: ({ key }) =>
    key == "access" && process.env.NODE_ENV != "local"
      ? verify({
          url: process.env.PUBLIC_KEY_URL,
          key,
        })
      : gcpKms.verify({
          ring: "jwt",
          key,
          location: "global",
          project: process.env.GCP_PROJECT,
        }),
  ...(services && { services }),
  ...(config.spec && { spec: config.spec }),
});
