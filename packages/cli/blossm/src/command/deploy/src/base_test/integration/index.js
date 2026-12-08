import assertResponse from "../assert_response.js";
import push from "../pubsub.js";
import "localenv";
import * as chai from "chai";
import { string as dateString } from "@blossm/datetime";
import uuid from "@blossm/uuid";
import eventStore from "@blossm/event-store-rpc";
import createEvent from "@blossm/create-event";
import { hash } from "@blossm/crypt";
import gcpKms from "@blossm/gcp-kms";
import gcpSecret from "@blossm/gcp-secret";
import hmac from "@blossm/hmac";
import rerun from "@blossm/command-event/rerun.js";
import config from "../../config.json" with { type: "json" };
import main from "../../main.js";
import functions from "../../functions.js";

import request from "@blossm/request";

const { expect } = chai;

const url = `http://${process.env.MAIN_CONTAINER_NAME}`;

// Each of the three is checked when the step states it, whether or not the
// others are there. `tokens` is held against the answer's `_tokens` and
// `revoke` against its `_revoke`, each as `response` is held against the body:
// what is stated must be there, and a blank value only has to be present.
const checkResponse = ({ data, step }) => {
  if (step.response !== undefined)
    assertResponse({ data, expected: step.response });
  for (const [stated, answered] of [
    ["tokens", "_tokens"],
    ["revoke", "_revoke"],
  ]) {
    if (step[stated] === undefined) continue;
    expect(data?.[answered], `the answer's ${answered}`).to.exist;
    assertResponse({ data: data[answered], expected: step[stated] });
  }
};

const formattedPayload = async (payload) => {
  let result = {};
  for (const property in payload) {
    if (
      typeof payload[property] == "object" &&
      !(payload[property] instanceof Array)
    ) {
      if (payload[property].type == "encrypt") {
        result[property] = await gcpKms.encrypt({
          message: payload[property].message,
          key: payload[property].key,
          ring: payload[property].ring,
          location: "global",
          project: process.env.GCP_PROJECT,
          format: payload[property].format,
        });
      } else if (payload[property].type == "hmac") {
        result[property] = await hmac.create({
          secret: await gcpSecret.get(payload[property].secretKey),
          message: payload[property].message,
        });
      } else {
        result[property] = await formattedPayload(payload[property]);
      }
    } else if (
      typeof payload[property] == "string" &&
      payload[property].startsWith("#")
    ) {
      const s = payload[property].substring(payload[property].indexOf("#") + 1);
      const h = await hash(s);
      result[property] = h;
    } else {
      result[property] = payload[property];
    }
  }

  return result;
};
// How many events each event store beside the command holds.
const eventCounts = async () => {
  const counts = {};
  for (const { procedure, domain, service } of config.testing.dependencies) {
    if (procedure != "event-store") continue;
    const store = eventStore({ domain, service });
    const roots = [];
    await store.rootStream(({ root }) => roots.push(root));
    counts[`${domain}.${service}`] = 0;
    for (const root of roots)
      counts[`${domain}.${service}`] += (await store.count(root)).body.count;
  }
  return counts;
};

// A step that states an `event` runs the command because that event was
// saved. The event is stored for real, and its notice is pushed to the
// command's route for it as Pub/Sub pushes it: once, once more, and then twice
// at the same time. Pub/Sub sends a notice at least once, so all of them are
// answered alike and none after the first may write anything.
const executeEventStep = async (step, context) => {
  const rule = config.rules.find((rule) =>
    ["action", "domain", "service"].every(
      (key) => rule[key] == step.event[key],
    ),
  );
  const {
    body: {
      events: [source],
    },
  } = await eventStore({ domain: rule.domain, service: rule.service })
    .set({ ...(step.claims && { claims: step.claims }) })
    .add({
      eventData: [
        {
          event: createEvent({
            root: step.root,
            payload: await formattedPayload(step.payload || {}),
            action: rule.action,
            domain: rule.domain,
            service: rule.service,
            network: process.env.NETWORK,
            context,
          }),
        },
      ],
      returnEvents: true,
    });

  const deliver = async () => {
    const response = await request.post(
      `${url}/_events/${encodeURIComponent(rule.id)}`,
      { body: push(source) },
    );
    if (response.statusCode != step.code) console.log("response: ", response);
    expect(response.statusCode).to.equal(step.code);
  };

  await deliver();
  // Only finished work leaves something to hold a second delivery to.
  if (step.code != 204) return;

  const counts = await eventCounts();
  await deliver();
  await Promise.all([deliver(), deliver()]);
  expect(await eventCounts(), "events written by a repeated notice").to.eql(
    counts,
  );

  // The same work once more with its completion hidden, as after a crash
  // that lost it: every step it takes must be one already stored.
  await rerun({
    options: { mainFn: main, rules: config.rules, ...functions },
    rule: rule.id,
    event: source,
    countsFn: eventCounts,
  });
};

const executeStep = async (step) => {
  if (step.pre) {
    for (const {
      action,
      domain,
      service,
      root,
      payload = {},
      groupsAdded,
    } of step.pre) {
      const stateEvent = createEvent({
        root,
        payload: await formattedPayload(payload),
        action,
        domain,
        service,
        network: process.env.NETWORK,
        groupsAdded,
      });

      await eventStore({ domain, service }).add({
        eventData: [{ event: stateEvent }],
      });
    }
  }

  const necessaryContext = {};
  if (config.contexts) {
    for (const c of config.contexts) {
      necessaryContext[c] = "something";
    }
  }

  if (step.event)
    return executeEventStep(step, { ...necessaryContext, ...step.context });

  const response = await request.post(url, {
    body: {
      root: step.root,
      headers: {
        //In non-test environments, the command issuer sets the issued date.
        issued: dateString(),
        accepted: dateString(),
        //In non-test environments, a gateway adds an id.
        id: uuid(),
        ...(step.idempotency !== undefined && {
          idempotency: step.idempotency,
        }),
      },
      options: step.options,
      context: {
        ...necessaryContext,
        ...step.context,
      },
      tx: {
        callerHmac: step.callerHmac,
      },
      payload: {
        ...step.payload,
      },
      claims: {
        ...step.claims,
      },
    },
  });

  if (response.statusCode != step.code) {
    console.log("response: ", response);
  }

  expect(response.statusCode).to.equal(step.code);

  checkResponse({ data: response.body, step });
};

describe("Command handler integration tests", () => {
  it("should return successfully", async () => {
    if (config.contexts) {
      const response = await request.post(url, {
        body: {
          context: {},
        },
      });

      expect(response.statusCode).to.equal(403);
    }

    let i = 0;
    for (const step of config.testing.steps) {
      console.log("Executing step ", i++);
      await executeStep(step);
    }
  });

  it("should return an error if incorrect params", async () => {
    if (
      !config.testing.validate ||
      !config.testing.validate.bad ||
      !config.testing.validate.bad[0]
    )
      return;

    const necessaryContext = {};
    if (config.contexts) {
      for (const c of config.contexts) {
        necessaryContext[c] = "something";
      }
    }

    const response = await request.post(url, {
      body: {
        // A command that needs a root refuses a request without one before it
        // looks at the payload.
        ...(config.root && { root: "some-root" }),
        headers: {
          issued: dateString(),
          accepted: dateString(),
          id: uuid(),
        },
        payload: createBadPayload({
          bad: config.testing.validate.bad[0],
          ok: config.testing.validate.ok[0],
        }),
        context: necessaryContext,
        claims: {
          iss: "some-iss",
          aud: "some-aud",
        },
      },
    });

    expect(response.statusCode).to.equal(409);
  });

  it("should return an error if a required root is missing", async () => {
    if (!config.root) return;

    const response = await request.post(url, {
      body: {
        headers: {
          issued: dateString(),
          accepted: dateString(),
          id: uuid(),
        },
        payload: (config.testing.validate?.ok || [])[0] || {},
        context: Object.fromEntries(
          (config.contexts || []).map((c) => [c, "something"]),
        ),
      },
    });

    expect(response.statusCode).to.equal(400);
  });
});

const createBadPayload = ({ bad, ok }) => {
  let payload = { ...bad };

  for (const property in ok) {
    payload[property] =
      bad[property] != undefined
        ? typeof ok[property] == "object" &&
          !(ok[property] instanceof Array) &&
          typeof bad[property] == "object" &&
          !(bad[property] instanceof Array)
          ? createBadPayload({
              bad: bad[property],
              ok: ok[property],
            })
          : (payload[property] = bad[property])
        : (payload[property] = ok[property]);
  }

  return payload;
};
