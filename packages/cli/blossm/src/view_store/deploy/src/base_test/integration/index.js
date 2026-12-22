import "localenv";
import * as chai from "chai";

import request from "@blossm/request";
import uuid from "@blossm/uuid";
// import eventStore from "@blossm/event-store-rpc";
// import createEvent from "@blossm/create-event";

import config from "../../config.json" with { type: "json" };
import expectations from "../expectations.js";

const { expect } = chai;

const url = `http://${process.env.MAIN_CONTAINER_NAME}`;

const contextRoot = "some-context-root";
const contextService = "some-context-service";
const contextNetwork = "some-context-network";

const principalRoot = "some-principal-root";
const principalService = "some-principal-service";
const principalNetwork = "some-principal-network";

//These must match whats in merge-cli-template
const groupRoot = "some-group-root";
const groupService = "some-group-service";
const groupNetwork = "some-group-network";

// Every write and removal is marked. The store keeps a row's marks for
// good and these rows have the same ids in every run, so each run marks
// as a root of its own, and each mutation with the next number.
const markRoot = uuid();
let markNumber = 0;
const mark = () => ({
  network: "some-mark-network",
  service: "some-mark-service",
  domain: "some-mark-domain",
  root: markRoot,
  number: markNumber++,
  generation: 0,
});

//TODO test idStream
//TODO test text query
describe("View store base integration tests", () => {
  const testParamQueries = async () => {
    const id = "some-id";
    const examples = config.testing.examples;
    const moreIds = [];
    expect(examples.length).to.be.greaterThan(1);

    if (config.testing.empty) {
      const emptyResponse = await request.get(url, {
        query: {
          includeCount: true,
          context: {
            ...(process.env.CONTEXT && {
              [process.env.CONTEXT]: {
                root: contextRoot,
                service: contextService,
                network: contextNetwork,
              },
            }),
            ...(config.group && {
              principal: {
                root: principalRoot,
                service: principalService,
                network: principalNetwork,
              },
            }),
          },
        },
      });

      expect(emptyResponse.statusCode).to.equal(200);

      const {
        updates: emptyUpdates,
        count: emptyCount,
        content: emptyContent,
      } = JSON.parse(emptyResponse.body);

      expect(emptyCount).to.equal(0);
      expect(emptyUpdates).to.exist;

      for (const key in config.testing.empty) {
        expect(emptyContent[key]).to.deep.equal(config.testing.empty[key]);
      }
    }

    const response0 = await request.put(`${url}/${id}`, {
      body: {
        mark: mark(),
        update: examples[0].update,
        context: {
          ...(process.env.CONTEXT && {
            [process.env.CONTEXT]: {
              root: contextRoot,
              service: contextService,
              network: contextNetwork,
            },
          }),
          ...(config.group && {
            groups: [
              {
                root: groupRoot,
                service: groupService,
                network: groupNetwork,
              },
            ],
          }),
        },
        ...(config.group && {
          groups: [
            {
              root: groupRoot,
              service: groupService,
              network: groupNetwork,
            },
          ],
        }),
      },
    });

    expect(response0.statusCode).to.equal(200);
    if (config.key) {
      expect(JSON.parse(response0.body).keys).to.exist;
    }

    if (config.group) {
      const forbiddenResponse = await request.get(url, {
        query: {
          context: {},
        },
      });

      expect(forbiddenResponse.statusCode).to.equal(403);
    }

    const response1 = await request.get(url, {
      query: {
        includeCount: true,
        context: {
          ...(process.env.CONTEXT && {
            [process.env.CONTEXT]: {
              root: contextRoot,
              service: contextService,
              network: contextNetwork,
            },
          }),
          ...(config.group && {
            principal: {
              root: principalRoot,
              service: principalService,
              network: principalNetwork,
            },
          }),
        },
      },
    });

    expect(response1.statusCode).to.equal(200);
    const {
      updates: updates0,
      count: count0,
      content: content0,
    } = JSON.parse(response1.body);

    const parsedBody0 = config.one ? content0 : content0[0];

    expect(updates0).to.exist;
    !config.one ? expect(count0).to.equal(1) : expect(count0).to.be.undefined;

    expect(response1.statusCode).to.equal(200);

    for (const key in examples[0].get) {
      expect(parsedBody0[key]).to.deep.equal(examples[0].get[key]);
    }

    for (const example of config.testing.examples.length > 2
      ? config.testing.examples.slice(2)
      : []) {
      const moreId = uuid();
      moreIds.push(moreId);
      const moreResponse0 = await request.put(`${url}/${moreId}`, {
        body: {
          mark: mark(),
          update: example.update,
          context: {
            ...(process.env.CONTEXT && {
              [process.env.CONTEXT]: {
                root: contextRoot,
                service: contextService,
                network: contextNetwork,
              },
            }),
          },
          ...(config.group && {
            groups: [
              {
                root: groupRoot,
                service: groupService,
                network: groupNetwork,
              },
            ],
          }),
        },
      });

      expect(moreResponse0.statusCode).to.equal(200);

      // By its id, for the same reason.
      const moreResponse1 = await request.get(`${url}/${moreId}`, {
        query: {
          includeCount: true,
          ...(example.query && { query: example.query }),
          context: {
            ...(process.env.CONTEXT && {
              [process.env.CONTEXT]: {
                root: contextRoot,
                service: contextService,
                network: contextNetwork,
              },
            }),
            ...(config.group && {
              principal: {
                root: principalRoot,
                service: principalService,
                network: principalNetwork,
              },
            }),
          },
        },
      });

      const {
        updates: moreUpdate,
        count: moreCount,
        content: moreContent,
      } = JSON.parse(moreResponse1.body);

      const moreParsedBody = config.one ? moreContent : moreContent[0];

      expect(moreUpdate).to.exist;
      !config.one
        ? expect(moreCount).to.equal(1)
        : expect(moreCount).to.be.undefined;

      expect(moreResponse1.statusCode).to.equal(200);
      for (const key in example.get) {
        expect(moreParsedBody[key]).to.deep.equal(example.get[key]);
      }
    }

    const response2 = await request.put(`${url}/${id}`, {
      body: {
        mark: mark(),
        update: examples[1].update,
        context: {
          ...(process.env.CONTEXT && {
            [process.env.CONTEXT]: {
              root: contextRoot,
              service: contextService,
              network: contextNetwork,
            },
          }),
        },
        ...(config.group && {
          groups: [
            {
              root: groupRoot,
              service: groupService,
              network: groupNetwork,
            },
          ],
        }),
      },
    });

    expect(response2.statusCode).to.equal(200);

    // Read by its id: the further examples above are rows too, and no
    // order among them is asked for.
    const response3 = await request.get(`${url}/${id}`, {
      query: {
        includeCount: true,
        context: {
          ...(process.env.CONTEXT && {
            [process.env.CONTEXT]: {
              root: contextRoot,
              service: contextService,
              network: contextNetwork,
            },
          }),
          ...(config.group && {
            principal: {
              root: principalRoot,
              service: principalService,
              network: principalNetwork,
            },
          }),
        },
      },
    });

    expect(response3.statusCode).to.equal(200);
    const {
      updates: updates1,
      count: count1,
      content: content1,
    } = JSON.parse(response3.body);

    const parsedBody1 = config.one ? content1 : content1[0];

    expect(updates1).to.exist;
    !config.one ? expect(count1).to.equal(1) : expect(count1).to.be.undefined;

    for (const key in examples[1].get) {
      expect(parsedBody1[key]).to.deep.equal(examples[1].get[key]);
    }

    const response9 = await request.del(`${url}/${id}`, {
      query: {
        mark: mark(),
        context: {
          ...(process.env.CONTEXT && {
            [process.env.CONTEXT]: {
              root: contextRoot,
              service: contextService,
              network: contextNetwork,
            },
          }),
        },
      },
    });

    const parsedBody9 = JSON.parse(response9.body);
    expect(response9.statusCode).to.equal(200);
    expect(parsedBody9.deletedCount).to.equal(1);

    // Each sort reads rows of its own: under a context of its own where the
    // view has one, and with every earlier row gone where it has none.
    const scoped = (root) => ({
      ...(process.env.CONTEXT && {
        [process.env.CONTEXT]: {
          root,
          service: contextService,
          network: contextNetwork,
        },
      }),
    });
    const remove = async (rowId, root) => {
      const response = await request.del(`${url}/${rowId}`, {
        query: { context: scoped(root), mark: mark() },
      });
      expect(response.statusCode).to.equal(200);
    };
    for (const moreId of moreIds) await remove(moreId, contextRoot);

    for (const sort of config.testing.sorts ?? []) {
      const index = config.indexes[sort.index][0];
      const reverseIndex = Object.fromEntries(
        Object.entries(index).map(([key, direction]) => [key, -direction]),
      );
      // `order` places every example, first to last.
      expect([...sort.order].sort((a, b) => a - b)).to.deep.equal(
        examples.map((_, position) => position),
      );
      const inOrder = sort.order.map((position) => examples[position]);
      const root = uuid();
      const rowIds = [];
      const write = async () => {
        for (const example of examples) {
          const rowId = uuid();
          rowIds.push(rowId);
          const response = await request.put(`${url}/${rowId}`, {
            body: {
              mark: mark(),
              update: example.update,
              context: scoped(root),
              ...(config.group && {
                groups: [
                  {
                    root: groupRoot,
                    service: groupService,
                    network: groupNetwork,
                  },
                ],
              }),
            },
          });
          expect(response.statusCode).to.equal(200);
        }
      };
      const read = async (query) => {
        const response = await request.get(url, {
          query: {
            includeCount: true,
            context: {
              ...scoped(root),
              ...(config.group && {
                principal: {
                  root: principalRoot,
                  service: principalService,
                  network: principalNetwork,
                },
              }),
            },
            ...query,
          },
        });
        expect(response.statusCode).to.equal(200);
        const { updates, count, content } = JSON.parse(response.body);
        expect(updates).to.exist;
        return { count, content };
      };
      const matches = (row, example) => {
        for (const key in example.get)
          expect(row[key]).to.deep.equal(example.get[key]);
      };

      await write();
      // As declared, then the other way round. A view of one row gives the
      // first of each.
      for (const [given, expected] of [
        [index, inOrder],
        [reverseIndex, [...inOrder].reverse()],
      ]) {
        // Every row, not a first page of them.
        const { count, content } = await read({
          sort: given,
          limit: examples.length,
        });
        if (config.one) {
          expect(count).to.be.undefined;
          matches(content, expected[0]);
          continue;
        }
        expect(count).to.equal(examples.length);
        expect(content).to.have.length(examples.length);
        content.forEach((row, position) => matches(row, expected[position]));
      }

      // With each example twice, the second row is the first example again.
      await write();
      const { count, content } = await read({
        sort: index,
        limit: 1,
        skip: 1,
      });
      if (config.one) expect(count).to.be.undefined;
      else {
        expect(count).to.equal(examples.length * 2);
        expect(content).to.have.length(1);
      }
      matches(config.one ? content : content[0], inOrder[0]);

      for (const rowId of rowIds) await remove(rowId, root);
    }
  };

  // const testStreaming = async () => {
  //   const example0 = testing.examples.first;
  //   const example1 = testing.examples.second;

  //   expect(example0).to.exist;
  //   expect(example1).to.exist;

  //   const id0 = "some-id";
  //   const id1 = "some-other-id";

  //   const response = await request.post(url, {
  //     body: {
  //       query: {
  //         id: id0,
  //       },
  //       view: {
  //         body: { id: id0, ...example0.put },
  //         headers: {
  //           [process.env.CONTEXT]: {
  //             root: contextRoot,
  //             service: contextService,
  //             network: contextNetwork,
  //           },
  //         },
  //       },
  //     },
  //   });

  //   expect(response.statusCode).to.equal(200);
  //   const response1 = await request.put(`${url}/${root1}`, {
  //     body: {
  //       view: {
  //         body: example1.put,
  //         headers: {
  //           [process.env.CONTEXT]: {
  //             root: contextRoot,
  //             service: contextService,
  //             network: contextNetwork,
  //           },
  //           ...(domainRoot && {
  //             [process.env.DOMAIN]: {
  //               root: domainRoot,
  //               service: process.env.SERVICE,
  //               network: process.env.NETWORK,
  //             },
  //           }),
  //         },
  //       },
  //     },
  //   });
  //   expect(response1.statusCode).to.equal(200);
  //   let roots = [];
  //   await request.stream(
  //     `${url}/stream${domainRoot ? `/${domainRoot}` : ""}`,
  //     (data) => {
  //       const parsedData = JSON.parse(data.toString().trim());
  //       roots.push(parsedData.headers.root);

  //       if (data.root == root0) {
  //         for (const key in example0.get) {
  //           if (key == "root") {
  //             expect(parsedData.body[key]).to.deep.equal(root0);
  //           } else {
  //             expect(parsedData.body[key]).to.deep.equal(example0.get[key]);
  //           }
  //         }
  //       }

  //       if (data.roots == root1) {
  //         for (const key in example1.get) {
  //           if (key == "root") {
  //             expect(parsedData.body[key]).to.deep.equal(root1);
  //           } else {
  //             expect(parsedData.body[key]).to.deep.equal(example1.get[key]);
  //           }
  //         }
  //       }
  //     },
  //     {
  //       query: {
  //         context: {
  //           [process.env.CONTEXT]: {
  //             root: contextRoot,
  //             service: contextService,
  //             network: contextNetwork,
  //           },
  //         },
  //       },
  //     }
  //   );
  //   expect(roots).to.include(root0);
  //   expect(roots).to.include(root1);
  // };

  it("should return successfully", async () => {
    await testParamQueries();
    // await testStreaming();
  });

  it("should return an error if incorrect params", async () => {
    //Grab a property from the schema and pass a wrong value to it.
    for (const property in config.schema) {
      const badValue =
        config.schema[property] == "String" ||
        (typeof config.schema[property] == "object" &&
          config.schema[property]["type"] == "String")
          ? { a: 1 } //pass an object to a String property
          : "some-string"; // or, pass a string to a non-String property
      const id = "some-id";
      const response = await request.put(`${url}/${id}`, {
        body: {
          mark: mark(),
          update: { id, [property]: badValue },
          context: {
            ...(process.env.CONTEXT && {
              [process.env.CONTEXT]: {
                root: contextRoot,
                service: contextService,
                network: contextNetwork,
              },
            }),
          },
          ...(config.group && {
            groups: [
              {
                root: groupRoot,
                service: groupService,
                network: groupNetwork,
              },
            ],
          }),
        },
      });
      expect(response.statusCode).to.equal(expectations.invalidValueStatus);
      return;
    }
  });
});
