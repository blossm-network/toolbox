import fact from "@blossm/fact-rpc";
import { invalidCredentials } from "@blossm/errors";

// The fact also refuses a principal that is no longer in the scene's group.
export default async ({
  scene,
  principal,
  token: { internalFn, externalFn },
}) => {
  const { body: deleted } = await fact({
    name: "deleted",
    domain: "scene",
    service: scene.service,
    network: scene.network,
  })
    .set({
      token: {
        internalFn,
        externalFn,
      },
      context: { scene, ...(principal && { principal }) },
    })
    .read();

  if (deleted) throw invalidCredentials.message("This scene has been deleted.");
};
