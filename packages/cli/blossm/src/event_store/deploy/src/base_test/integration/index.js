import "localenv";
import * as chai from "chai";
import chaiDatetime from "chai-datetime";
import sinonChai from "sinon-chai";
import crypto from "crypto";
import request from "@blossm/request";
import { string as dateString } from "@blossm/datetime";
import hash from "@blossm/hash";
import { hasOptions } from "@blossm/format-mongodb-schema";
import uuid from "@blossm/uuid";
import config from "./../../config.json" with { type: "json" };
import topics from "../topic.js";
import expectations from "../expectations.js";

chai.use(sinonChai);
chai.use(chaiDatetime);
const { expect } = chai;

const url = `http://${process.env.MAIN_CONTAINER_NAME}`;

const topic = `some-topic.${process.env.DOMAIN}.${process.env.SERVICE}`;
// const sub = `a${uuid()}`; //needs to start with a letter
const version = 0;

// The state an example leaves behind, where that is not its payload: `result`
// is the aggregate's state once the examples up to and including this one
// have been applied in order.
const stateAfter = (example) => example.result ?? example.payload;

const expectState = (state, example) => {
  const expected = stateAfter(example);
  for (const property in expected)
    expect(state[property], `state.${property}`).to.deep.equal(
      expected[property],
    );
};

describe("Event store integration tests", () => {
  expect(config.testing.examples.length).to.be.greaterThan(1);
  const example0 = config.testing.examples[0];
  const example1 = config.testing.examples[1];

  before(async () => await topics.create(topic));
  after(async () => await topics.del(topic));

  it("should have examples", () => {
    expect(example0).to.exist;
    expect(example1).to.exist;
  });

  it("should return successfully", async () => {
    const root = uuid();
    const now = dateString();

    const countResponse = await request.get(`${url}/count/${root}`);
    const parsedCountBody = JSON.parse(countResponse.body);

    expect(parsedCountBody.count).to.equal(0);

    const genesisBlockResponse = await request.post(`${url}/create-block`);

    expect(genesisBlockResponse.statusCode).to.equal(200);
    const parsedGenesisBlockBody = JSON.parse(genesisBlockResponse.body);
    expect(parsedGenesisBlockBody.hash).to.equal(
      hash(parsedGenesisBlockBody.headers).create(),
    );

    const response0 = await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root,
                idempotency: uuid(),
                topic,
                created: now,
                action: example0.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
                version,
              },
              payload: example0.payload,
            },
          },
        ],
      },
    });

    expect(response0.statusCode).to.equal(204);

    const newCountResponse = await request.get(`${url}/count/${root}`);
    const newParsedCountBody = JSON.parse(newCountResponse.body);

    expect(newParsedCountBody.count).to.equal(1);

    const response1 = await request.get(`${url}/${root}`);
    expect(response1.statusCode).to.equal(200);

    const parsedBody1 = JSON.parse(response1.body);
    expectState(parsedBody1.state, example0);

    // Server-authoritative committed timestamps are assigned during response0
    // above; take a cutoff strictly between event 0 and subsequent writes so
    // stream-aggregates?timestamp returns root at event 0 while excluding
    // response2, root2, and backdated root3.
    await new Promise((resolve) => setTimeout(resolve, 25));
    const afterFirstEvent = dateString();
    await new Promise((resolve) => setTimeout(resolve, 25));

    const response2 = await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root,
                topic,
                idempotency: uuid(),
                created: dateString(),
                version,
                action: example1.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: example1.payload,
            },
          },
        ],
      },
    });

    expect(response2.statusCode).to.equal(204);

    const response3 = await request.get(`${url}/${root}`);
    expect(response3.statusCode).to.equal(200);

    const parsedBody3 = JSON.parse(response3.body);
    expectState(parsedBody3.state, example1);

    //Test stream
    let currentNumber = 0;
    await request.stream(`${url}/stream-aggregates`, (data) => {
      const parsedData = JSON.parse(data.toString());
      expect(parsedData.headers.lastEventNumber).to.equal(1);
      currentNumber++;
    });
    expect(currentNumber).to.equal(1);

    //Test root stream
    await request.stream(
      `${url}/roots`,
      (data) => {
        const parsedData = JSON.parse(data.toString());
        expect(parsedData.root).to.equal(root);
      },
      {
        query: {},
      },
    );

    const root2 = uuid();
    await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root: root2,
                topic,
                idempotency: uuid(),
                //Use the previous date
                created: dateString(),
                version,
                action: example1.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: example1.payload,
            },
          },
        ],
      },
    });
    const root3 = uuid();
    //Test stream with actions and root qualifiers
    await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root: root3,
                topic,
                idempotency: uuid(),
                //Use the previous date
                created: now,
                version,
                action: example1.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: example1.payload,
            },
          },
        ],
      },
    });

    let aggregateCount = 0;
    await request.stream(
      `${url}/stream-aggregates`,
      (data) => {
        aggregateCount++;
        const parsedData = JSON.parse(data.toString());
        if (parsedData.headers.root == root) {
          expect(parsedData.headers.lastEventNumber).to.equal(0);
        } else {
          // root3 was committed after `afterFirstEvent`, even though client backdated headers.created.
          expect(1).to.equal(2);
        }
      },
      {
        query: {
          timestamp: afterFirstEvent,
        },
      },
    );
    expect(aggregateCount).to.equal(1);

    const blockResponse = await request.post(`${url}/create-block`);

    expect(blockResponse.statusCode).to.equal(200);
    const parsedBlockBody = JSON.parse(blockResponse.body);
    expect(parsedBlockBody.hash).to.equal(
      hash(parsedBlockBody.headers).create(),
    );
    expect(parsedBlockBody.headers.pHash).to.equal(parsedGenesisBlockBody.hash);
    expect(parsedBlockBody.headers.number).to.equal(1);

    expect(
      crypto.verify(
        null,
        Buffer.from(parsedBlockBody.hash),
        Buffer.from(parsedBlockBody.headers.key, "base64").toString("utf8"),
        Buffer.from(parsedBlockBody.signature, "base64"),
      ),
    ).to.be.true;

    ///Test indexes
    for (const index of config.indexes || []) {
      const indexParts = index.split(".");
      //order matters since example1 was the last to be added.
      const example = [example1, example0].find((e) => {
        let obj = e.payload;
        for (const part of indexParts) {
          obj = obj[part];
          if (obj instanceof Array) {
            obj = obj[0];
          }
          if (obj == undefined) return false;
        }
        return true;
      });
      let value = example.payload;
      for (const part of indexParts) {
        value = value[part];
        if (value instanceof Array) {
          value = value[0];
        }
      }

      const response4 = await request.get(url, {
        query: {
          // The store takes the pairs as JSON, as @blossm/event-store-rpc
          // sends them, so a value keeps its type.
          pairs: JSON.stringify([{ key: index, value }]),
        },
      });

      expect(response4.statusCode).to.equal(200);

      const parsedBody4 = JSON.parse(response4.body);

      // The root both examples were applied to, among the roots that match.
      const found = parsedBody4.find(({ headers }) => headers.root == root);
      expect(found, `the root read by ${index}`).to.exist;
      expectState(found.state, example1);
    }

    // const beforeDate = dateString();

    // ///Test block limit
    // const eventData1 = [];
    // const eventData2 = [];
    // for (let i = 0; i < 100; i++) {
    //   eventData1.push({
    //     event: {
    //       headers: {
    //         root: uuid(),
    //         topic,
    //         idempotency: uuid(),
    //         created: beforeDate,
    //         version,
    //         action: example1.action,
    //         domain: config.domain,
    //         service: config.service,
    //         network: process.env.NETWORK,
    //       },
    //       payload: example1.payload,
    //     },
    //   });
    // }
    // for (let i = 0; i < 10; i++) {
    //   eventData2.push({
    //     event: {
    //       headers: {
    //         root: uuid(),
    //         topic,
    //         idempotency: uuid(),
    //         created: beforeDate,
    //         version,
    //         action: example1.action,
    //         domain: config.domain,
    //         service: config.service,
    //         network: process.env.NETWORK,
    //       },
    //       payload: example1.payload,
    //     },
    //   });
    // }
    // await request.post(url, {
    //   body: {
    //     eventData: eventData1,
    //   },
    // });
    // await request.post(url, {
    //   body: {
    //     eventData: eventData2,
    //   },
    // });

    // const bigBlockResponse = await request.post(`${url}/create-block`);

    // console.log({ bigBlockResponse });
    // expect(bigBlockResponse.statusCode).to.equal(200);
    // const parsedBigBlockBody = JSON.parse(bigBlockResponse.body);
    // expect(parsedBigBlockBody.headers.sCount).to.equal(100);
  });
  it("should apply every example in order", async () => {
    const root = uuid();
    let count = 0;
    for (const example of config.testing.examples) {
      const response = await request.post(url, {
        body: {
          eventData: [
            {
              event: {
                headers: {
                  root,
                  topic,
                  idempotency: uuid(),
                  created: dateString(),
                  version,
                  action: example.action,
                  domain: config.domain,
                  service: config.service,
                  network: process.env.NETWORK,
                },
                payload: example.payload,
              },
            },
          ],
        },
      });
      expect(response.statusCode, `example ${count}`).to.equal(204);

      const countResponse = await request.get(`${url}/count/${root}`);
      expect(JSON.parse(countResponse.body).count).to.equal(++count);

      const aggregateResponse = await request.get(`${url}/${root}`);
      expect(aggregateResponse.statusCode).to.equal(200);
      expectState(JSON.parse(aggregateResponse.body).state, example);
    }
  });
  it("should return successfully adding two events together", async () => {
    const root = uuid();

    const response = await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root,
                topic,
                idempotency: uuid(),
                created: dateString(),
                version,
                action: example0.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: example0.payload,
            },
          },
          {
            event: {
              headers: {
                root,
                topic,
                idempotency: uuid(),
                created: dateString(),
                version,
                action: example1.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: example1.payload,
            },
          },
        ],
      },
    });

    expect(response.statusCode).to.equal(204);
  });

  //No longer can publish in local env.
  // it("should publish event successfully", (done) => {
  //   subscribe({
  //     topic,
  //     name: sub,
  //     fn: async (_, subscription) => {
  //       if (!subscription) throw "Subscription wasn't made";
  //       const root = uuid();
  //       subscription.once("message", async () => {
  //         await unsubscribe({ topic, name: sub });
  //         done();
  //       });
  //       request.post(url, {
  //         body: {
  //           eventData: [
  //             {
  //               event: {
  //                 headers: {
  //                   root,
  //                   topic,
  //                   idempotency: uuid(),
  //                   created: dateString(),
  //                   version,
  //                   action: example0.action,
  //                   domain: config.domain,
  //                   service: config.service,
  //                   network: process.env.NETWORK,
  //                 },
  //                 payload: example0.payload,
  //               },
  //             },
  //           ],
  //         },
  //       });
  //     },
  //   });
  // });
  const testIncorrectParams = async ({ payload, action }) => {
    const root = uuid();

    const response = await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root,
                topic,
                idempotency: uuid(),
                created: dateString(),
                version,
                action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload,
            },
          },
        ],
      },
    });
    expect(response.statusCode).to.equal(expectations.invalidPayloadStatus);
  };
  it("should not return an error if two simultaneous events are attempted", async () => {
    const root = uuid();

    const [response0, response1] = await Promise.all([
      request.post(url, {
        body: {
          eventData: [
            {
              event: {
                headers: {
                  root,
                  topic,
                  idempotency: uuid(),
                  created: dateString(),
                  version,
                  action: example0.action,
                  domain: config.domain,
                  service: config.service,
                  network: process.env.NETWORK,
                },
                payload: example0.payload,
              },
            },
          ],
        },
      }),

      request.post(url, {
        body: {
          eventData: [
            {
              event: {
                headers: {
                  root,
                  topic,
                  idempotency: uuid(),
                  created: dateString(),
                  version,
                  action: example1.action,
                  domain: config.domain,
                  service: config.service,
                  network: process.env.NETWORK,
                },
                payload: example1.payload,
              },
            },
          ],
        },
      }),
    ]);

    expect(response0.statusCode).to.equal(204);
    expect(response1.statusCode).to.equal(204);
  });

  const isAnyObject = (schema) =>
    String(schema) == "Object" ||
    (typeof schema == "object" &&
      schema !== null &&
      !(schema instanceof Array) &&
      String(schema.type) == "Object");

  const findBadValue = (schema, property) => {
    return schema[property] == "String" ||
      (typeof schema[property] == "object" &&
        !(schema[property] instanceof Array) &&
        (schema[property]["type"] == "String" ||
          (typeof schema[property]["type"] == "object" &&
            schema[property]["type"]["type"] == "String")))
      ? { a: 1 } //pass an object to a String property
      : "some-string"; // or, pass a string to a non-String property
  };

  // The example to put a wrong value into: one that holds the field, or the
  // first. A field no example holds is still sent wrong, so none is skipped.
  const seedFor = (property) =>
    config.testing.examples.find(
      (example) => example.payload?.[property] != undefined,
    ) ?? example0;

  const badObjectValue = async (key, schema) => {
    const seed = seedFor(key);
    for (const property in schema) {
      if (isAnyObject(schema[property])) continue;
      const badValue = findBadValue(schema, property);
      await testIncorrectParams({
        payload: {
          ...seed.payload,
          [key]: {
            ...seed.payload?.[key],
            [property]: badValue,
          },
        },
        action: seed.action,
      });
    }
    return "bad-object";
  };

  const badArraySubObjectValue = async (key, subkey, schema) => {
    const seed = seedFor(key);
    for (const property in schema[0][subkey]) {
      if (isAnyObject(schema[0][subkey][property])) continue;
      const badValue = findBadValue(schema[0][subkey], property);
      await testIncorrectParams({
        payload: {
          ...seed.payload,
          [key]: [
            {
              ...seed.payload?.[key]?.[0],
              [subkey]: {
                [property]: badValue,
              },
            },
          ],
        },
        action: seed.action,
      });
    }
    return "bad-object";
  };

  const badArrayValue = async (property, schema) => {
    const element = schema[0];
    const exampleToUse = seedFor(property);

    if (
      typeof element == "object" &&
      element != "String" &&
      element != "Number"
    ) {
      for (const objProperty in element) {
        if (isAnyObject(element[objProperty])) continue;
        if (typeof element[objProperty] == "object") {
          //this seems awk but its the only way that works.
          // ideally this should also return badValue and testIncorrect params.
          await badArraySubObjectValue(property, objProperty, schema);
        } else {
          const badValue = findBadValue(element, objProperty);
          await testIncorrectParams({
            payload: {
              ...exampleToUse.payload,
              [property]: [{ [objProperty]: badValue }],
            },
            action: exampleToUse.action,
          });
        }
      }
      return "bad-array";
    } else {
      if (!isAnyObject(element)) {
        const badValue = element == "String" ? { a: 1 } : "some-string";
        await testIncorrectParams({
          payload: { ...exampleToUse.payload, [property]: [badValue] },
          action: exampleToUse.action,
        });
      }
      return { some: "bad-array" };
    }
  };

  it("should return an error if incorrect params", async () => {
    //Grab a property from the schema and pass a wrong value to it.
    for (const property in config.schema) {
      // Nothing is a wrong value for an `Object`, or for a list of them.
      if (isAnyObject(config.schema[property])) continue;
      let badValue;
      if (
        typeof config.schema[property] == "object" &&
        !(config.schema[property] instanceof Array) &&
        // A map of fields, one of which may be called `type`, and not one
        // field with options. The store's own formatter says which.
        !hasOptions(config.schema[property])
      ) {
        badValue = await badObjectValue(property, config.schema[property]);
      } else if (config.schema[property] instanceof Array) {
        badValue = await badArrayValue(property, config.schema[property]);
      } else {
        badValue = findBadValue(config.schema, property);
      }

      const exampleToUse = seedFor(property);

      await testIncorrectParams({
        payload: { ...exampleToUse.payload, [property]: badValue },
        action: exampleToUse.action,
      });
    }
  });

  it("should return an error if bad number", async () => {
    const root = uuid();

    const response = await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root,
                topic,
                idempotency: uuid(),
                created: dateString(),
                version,
                action: example0.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: example0.payload,
            },
            number: 2,
          },
        ],
      },
    });
    expect(response.statusCode).to.equal(412);
  });
  it("should not return an error if same idempotency, but only one should be saved", async () => {
    const root = uuid();
    const idempotency = uuid();

    const response = await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root,
                topic,
                idempotency,
                created: dateString(),
                version,
                action: example0.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: { ...example0.payload, b: 2 },
            },
          },
          {
            event: {
              headers: {
                root,
                topic,
                idempotency,
                created: dateString(),
                version,
                action: example0.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: { ...example0.payload, a: 1 },
            },
          },
        ],
      },
    });
    expect(response.statusCode).to.equal(204);
    const otherResponse = await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root,
                topic,
                idempotency,
                created: dateString(),
                version,
                action: example0.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: example0.payload,
            },
          },
          {
            event: {
              headers: {
                root,
                topic,
                idempotency,
                created: dateString(),
                version,
                action: example0.action,
                domain: config.domain,
                service: config.service,
                network: process.env.NETWORK,
              },
              payload: example0.payload,
            },
          },
        ],
      },
    });
    expect(otherResponse.statusCode).to.equal(204);
    const countResponse = await request.get(`${url}/count/${root}`);
    const parsedCountBody = JSON.parse(countResponse.body);

    expect(parsedCountBody.count).to.equal(1);
  });
  it("should return an error if action is not recognized", async () => {
    const root = uuid();

    const response = await request.post(url, {
      body: {
        eventData: [
          {
            event: {
              headers: {
                root,
                topic,
                idempotency: uuid(),
                created: dateString(),
                version,
                action: "bogus",
                domain: config.domain,
                service: config.service,
              },
              payload: example0.payload,
            },
          },
        ],
      },
    });

    expect(response.statusCode).to.equal(400);
  });
});
