import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deploy, procedure, profile } from "./postgres_deploy_fixture.js";

// The real deploy command, on a store whose blossm.yaml is otherwise good.
describe("A testing block the build would not run", function () {
  this.timeout(30000);
  let root;
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-testing-"));
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  for (const [name, testing, message] of [
    [
      "an unknown member",
      { ...procedure.testing, banana: true },
      "testing.banana is not a known member of a event-store's tests",
    ],
    [
      "a member of another kind",
      { ...procedure.testing, normalize: [] },
      "testing.normalize is not run for a event-store.",
    ],
    [
      "an unknown nested member",
      {
        ...procedure.testing,
        examples: procedure.testing.examples.map((e) => ({ ...e, state: {} })),
      },
      "testing.examples[0].state is not a known member",
    ],
    [
      "a stand-in beside the procedure it stands in for",
      {
        ...procedure.testing,
        dependencies: [
          { procedure: "event-store", domain: "d", service: "s" },
          {
            procedure: "command",
            name: "n",
            domain: "d",
            service: "s",
            mocks: [{ method: "post" }],
          },
          { procedure: "command", name: "n", domain: "d", service: "s" },
        ],
      },
      "testing.dependencies[1] is not read: the build itself runs or stands in for the same thing",
    ],
  ])
    it(`stops the build at ${name}, before anything is submitted`, () => {
      const { result, calls, remaining } = deploy(root, profile(), [], {
        testing,
      });
      assert.notEqual(result.status, 0);
      assert.ok(
        (result.stderr + result.stdout).includes(message),
        result.stderr + result.stdout,
      );
      assert.deepEqual(calls, []);
      assert.deepEqual(remaining, []);
    });

  it("starts an event store's stated dependency beside it", () => {
    const { result, read } = deploy(root, profile(), [], {
      testing: {
        ...procedure.testing,
        dependencies: [
          {
            procedure: "http",
            host: "stated.example.test",
            mocks: [{ method: "get", path: "/", code: 200 }],
          },
          // All the build reads of a gateway stand-in, a false answer too.
          {
            procedure: "command-gateway",
            domain: "d",
            service: "s",
            mocks: [
              { command: "c", code: 202, response: false },
              { command: "e", calls: [{ code: 500 }, { response: 0 }] },
            ],
          },
        ],
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(read("docker-compose.yaml"), /stated\.example\.test/);
    const [http, gateway] = JSON.parse(read("config.json")).testing
      .dependencies;
    assert.equal(http.host, "stated.example.test");
    assert.match(gateway.host, /^c\.d\.s\./);
    assert.deepEqual(gateway.mocks, [
      { method: "post", path: "/c", code: 202, response: false },
      { method: "post", path: "/e", calls: [{ code: 500 }, { response: 0 }] },
    ]);
  });
});
