import "localenv";
import * as chai from "chai";
import { string as dateString } from "@blossm/datetime";
import getToken, { gatewayTokenOptions } from "@blossm/get-token";
import gcpPubsub from "@blossm/gcp-pubsub";

import request from "@blossm/request";
import config from "./../../config.json" with { type: "json" };

const { expect } = chai;

const url = `http://${process.env.MAIN_CONTAINER_NAME}`;

const existingTopics = [];
describe("Command gateway integration tests", () => {
  before(async () => {
    // The gateway reads the secret it names callers with before it listens,
    // so a request sent as soon as its container is up can be refused.
    for (let tries = 0; ; tries++) {
      try {
        await fetch(url);
        break;
      } catch (err) {
        if (tries == 60) throw err;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    const existence = await Promise.all(
      config.testing.topics.map((topic) => gcpPubsub.exists(topic)),
    );
    existingTopics.push(
      ...config.testing.topics.filter((_, i) => existence[i]),
    );
    await Promise.all(config.testing.topics.map((t) => gcpPubsub.create(t)));
  });
  after(
    async () =>
      await Promise.all(
        [...config.testing.topics].map(
          (t) => !existingTopics.includes(t) && gcpPubsub.del(t),
        ),
      ),
  );
  it("should return successfully", async () => {
    const parallelFns = [];
    for (const command of config.commands) {
      const tokenOptions = gatewayTokenOptions(command, {
        context: config.testing.context,
        contextName: config.context,
      });
      const needsToken = tokenOptions !== undefined;
      const { token } = needsToken ? await getToken(tokenOptions) : {};
      parallelFns.push(async () => {
        const response0 = await request.post(`${url}/${command.name}`, {
          body: {
            headers: {
              issued: dateString(),
              accepted: dateString(),
            },
            // The command's first valid example, so the request reaches the
            // command's logic and store instead of stopping at validation.
            payload: config.testing.payloads?.[command.name] ?? {},
          },
          ...(needsToken && {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }),
        });

        // The fixture is an access token. A command kept by another key must
        // refuse it, like any token its key didn't sign.
        if (command.key && command.key != "access")
          return expect(response0.statusCode).to.equal(401);
        expect(response0.statusCode).to.not.equal(401);
        expect(response0.statusCode).to.be.lessThan(500);
      });

      if (!needsToken) continue;

      parallelFns.push(async () => {
        const response1 = await request.post(`${url}/${command.name}`, {
          body: {
            headers: {
              issued: dateString(),
              accepted: dateString(),
            },
            payload: {},
          },
        });

        expect(response1.statusCode).to.equal(401);
      });

      parallelFns.push(async () => {
        const response2 = await request.post(`${url}/${command.name}`, {
          body: {
            headers: {
              issued: dateString(),
              accepted: dateString(),
            },
            payload: {},
          },
          headers: {
            Authorization: "Bearer bogusHeader.bogusPayload.bogusSignature",
          },
        });

        expect(response2.statusCode).to.equal(401);
      });
    }

    await Promise.all(parallelFns.map((fn) => fn()));
  });
});
