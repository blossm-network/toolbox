import assert from "node:assert/strict";
import { grants, keyShapes } from "@blossm/gcp-project-contract";
import hash from "@blossm/operation-hash";
import operationShortName from "@blossm/operation-short-name";
import directCallees, { readsRoles } from "../src/direct_callees.js";
import callerBindings, {
  bucketBindings,
} from "../src/write_build/caller_bindings.js";

const runtime = "blossm-start@blossm-dev.iam.gserviceaccount.com";
const serviceOf = (...parts) =>
  `us-east1-${operationShortName(parts)}-${hash(...parts)}`;

// One line per rendered binding: "<group> <resource> <member> <role>".
const rendered = (config, { serviceAccount = runtime, coreIsOwn } = {}) =>
  callerBindings({
    procedure: config.procedure,
    name: config.name,
    context: config.context,
    callees: directCallees(config, { coreIsOwn }),
    keys: config.keys,
    cloudRun: { serviceAccount },
    serviceName: "own-service",
    region: "us-east1",
    project: "blossm-dev",
  }).map(({ name, args }) => {
    assert.equal(name, "gcr.io/cloud-builders/gcloud");
    const flag = (key) =>
      args.find((a) => a.startsWith(`--${key}=`)).split("=")[1];
    const at = args.indexOf("add-iam-policy-binding");
    assert.equal(args.at(-1), "--quiet");
    assert(args.includes("--project=blossm-dev"));
    // Service and service-account bindings state that they are unconditional;
    // queue bindings have no such flag.
    assert.equal(args.includes("--condition=None"), args[0] != "tasks");
    return [
      args.slice(0, at).join(" "),
      args[0] == "kms"
        ? `${flag("location")}/${flag("keyring")}/${args[at + 1]}`
        : args[at + 1],
      flag("member").replace("serviceAccount:", ""),
      flag("role").replace("roles/", ""),
    ].join(" ");
  });

const invoker = (service, member) =>
  `run services ${service} ${member} run.invoker`;
const enqueuer = (queue) =>
  `tasks queues ${queue} ${runtime} cloudtasks.enqueuer`;

describe("Caller bindings", () => {
  const start = {
    procedure: "command",
    name: "start",
    domain: "session",
    service: "core",
  };
  const store = serviceOf("session", "core", "event-store");

  it("lets a command be checked in on and reach its own store", () => {
    assert.deepEqual(rendered(start), [
      invoker("own-service", runtime),
      invoker(store, runtime),
      enqueuer("event-store-core-session"),
    ]);
  });

  it("lets a command read the stores of the events it runs on", () => {
    const scene = serviceOf("scene", "core", "event-store");
    assert.deepEqual(
      rendered({
        ...start,
        events: [
          // Its own store, named once.
          { domain: "session", service: "core", actions: ["upgrade"] },
          { domain: "scene", service: "core", actions: ["register", "delete"] },
        ],
      }),
      [
        invoker("own-service", runtime),
        invoker(store, runtime),
        invoker(scene, runtime),
        enqueuer("event-store-core-session"),
        enqueuer("event-store-core-scene"),
      ],
    );
    // With its own store left out, the store it reads is still reached.
    assert.deepEqual(
      rendered({
        ...start,
        testing: { store: false },
        events: [{ domain: "scene", service: "core", actions: ["register"] }],
      }),
      [
        invoker("own-service", runtime),
        invoker(scene, runtime),
        enqueuer("event-store-core-scene"),
      ],
    );
  });

  it("adds declared procedures, never mocked or foreign ones", () => {
    const command = {
      ...start,
      testing: {
        store: false,
        dependencies: [
          {
            procedure: "command",
            name: "upgrade",
            domain: "session",
            service: "core",
          },
          {
            procedure: "fact",
            name: "roles",
            domain: "principal",
            service: "core",
          },
          {
            procedure: "fact",
            name: "mocked",
            domain: "x",
            service: "core",
            mocks: [],
          },
          {
            procedure: "fact",
            name: "foreign",
            domain: "x",
            service: "core",
            network: "n",
          },
          { name: "redis" },
        ],
      },
    };
    assert.deepEqual(rendered(command), [
      invoker("own-service", runtime),
      invoker(serviceOf("upgrade", "session", "core", "command"), runtime),
      invoker(serviceOf("roles", "principal", "core", "fact"), runtime),
      enqueuer("command-core-session-upgrade"),
    ]);
  });

  it("lets a gateway reach only the routes it serves", () => {
    const gateway = {
      procedure: "command-gateway",
      domain: "session",
      service: "core",
      commands: [
        { name: "start", protection: "context" },
        { name: "elsewhere", protection: "none", network: "other.network" },
      ],
    };
    // Public: no invoker binding on the gateway itself, and no queue access.
    assert.deepEqual(rendered(gateway), [
      invoker(serviceOf("start", "session", "core", "command"), runtime),
    ]);
  });

  it("adds the authorization facts for a strict route in the core network", () => {
    const gateway = {
      procedure: "fact-gateway",
      facts: [{ name: "public-key", protection: "none" }, { name: "mine" }],
    };
    const facts = [
      serviceOf("public-key", "fact"),
      serviceOf("mine", "fact"),
      serviceOf("terminated", "session", "core", "fact"),
      serviceOf("deleted", "scene", "core", "fact"),
      serviceOf("roles", "principal", "core", "fact"),
      serviceOf("permissions", "role", "core", "fact"),
      serviceOf("state", "key", "system", "fact"),
    ];
    assert.deepEqual(
      rendered(gateway),
      facts.map((fact) => invoker(fact, runtime)),
    );
    assert.deepEqual(
      rendered(gateway, { coreIsOwn: false }),
      facts.slice(0, 2).map((fact) => invoker(fact, runtime)),
    );
  });

  it("lets a projection read its stores and queue its view store and play", () => {
    const projection = {
      procedure: "projection",
      name: "sessions",
      context: "account",
      events: [{ domain: "session", service: "core", actions: ["start"] }],
    };
    assert.deepEqual(rendered(projection), [
      invoker("own-service", runtime),
      invoker(store, runtime),
      invoker(serviceOf("sessions", "account", "view-store"), runtime),
      // Where it pushes a written view's update, and asks who is in a group.
      invoker(serviceOf("push", "updates", "system", "command"), runtime),
      invoker(serviceOf("principals", "group", "core", "fact"), runtime),
      enqueuer("event-store-core-session"),
      enqueuer("view-store-account-sessions"),
      enqueuer("command-system-updates-push"),
      enqueuer("projection-account-sessions-play"),
      enqueuer("projection-account-sessions-replay"),
    ]);
  });

  it("lets only a grouped view store in the core network ask for groups", () => {
    const viewStore = { procedure: "view-store", name: "scenes" };
    const groups = serviceOf("groups", "principal", "core", "fact");
    assert.deepEqual(rendered({ ...viewStore, group: true }), [
      invoker("own-service", runtime),
      invoker(groups, runtime),
    ]);
    for (const lines of [
      rendered(viewStore),
      rendered({ ...viewStore, group: true }, { coreIsOwn: false }),
    ])
      assert(!lines.join("\n").includes(groups));
  });

  it("leaves another network's core to its gateways for a projection", () => {
    const projection = {
      procedure: "projection",
      name: "sessions",
      events: [],
    };
    const lines = rendered(projection, { coreIsOwn: false }).join("\n");
    assert(!lines.includes(serviceOf("push", "updates", "system", "command")));
    assert(!lines.includes(serviceOf("principals", "group", "core", "fact")));
  });

  it("grants the declared use of each key and rejects an unknown one", () => {
    const keys = [
      { ring: "jwt", name: "access", use: "sign" },
      { ring: "jwt", name: "access", use: "verify", location: "us-east1" },
    ];
    assert.deepEqual(
      rendered({ procedure: "fact", name: "public-key", keys }),
      [
        invoker("own-service", runtime),
        `kms keys global/jwt/access ${runtime} cloudkms.signer`,
        `kms keys global/jwt/access ${runtime} cloudkms.viewer`,
        `kms keys us-east1/jwt/access ${runtime} cloudkms.publicKeyViewer`,
        `kms keys us-east1/jwt/access ${runtime} cloudkms.viewer`,
      ],
    );
    for (const key of [
      { ring: "jwt", name: "access", use: "admin" },
      { name: "access", use: "sign" },
    ])
      assert.throws(
        () => rendered({ procedure: "fact", keys: [key] }),
        /^Error: blossm\.yaml: keys\[0\]\.(ring|use) must be /,
      );
    // Every use the project contract knows a key's shape for is one a
    // deployment grants, and there is no other.
    for (const use of Object.keys(keyShapes))
      assert(
        rendered({
          procedure: "fact",
          keys: [{ ring: "jwt", name: "access", use }],
        }).some((line) => line.startsWith("kms keys global/jwt/access ")),
        use,
      );
    // What goes into a command is a name of its kind and nothing else.
    for (const key of [
      { ring: "--project=another", name: "access", use: "sign" },
      { ring: "jwt", name: "a b", use: "sign" },
      { ring: "jwt", name: "access", location: "global --quiet", use: "sign" },
    ])
      assert.throws(
        () => rendered({ procedure: "fact", keys: [key] }),
        /^Error: blossm\.yaml: keys\[0\]\.(ring|name|location) must be /,
      );
  });

  it("grants read of the buckets a procedure uses, and no other", () => {
    // "<bucket> <member>" per grant.
    const buckets = (config) =>
      bucketBindings({
        keys: config.keys,
        readsRoles: readsRoles(config),
        secretBucket: "secrets",
        secretBucketKeyRing: "secrets-bucket",
        rolesBucket: "roles",
        member: runtime,
        project: "blossm-dev",
      }).map(({ entrypoint, args }) => {
        assert.equal(entrypoint, "bash");
        const command = args.slice(args.indexOf("--") + 1);
        assert.deepEqual(command.slice(0, 3), [
          "storage",
          "buckets",
          "add-iam-policy-binding",
        ]);
        // The one role the project contract lets a build give itself there.
        assert.equal(grants.deploy.bucketRead, "roles/storage.objectViewer");
        assert.deepEqual(
          command.filter((argument) => argument.startsWith("--role=")),
          [`--role=${grants.deploy.bucketRead}`],
        );
        return `${command[3]} ${command[4]}`;
      });
    const secret = { ring: "secrets-bucket", name: "hmac", use: "decrypt" };
    const member = `--member=serviceAccount:${runtime}`;
    assert.deepEqual(buckets({ procedure: "command", keys: [secret] }), [
      `gs://secrets ${member}`,
    ]);
    // A key outside the secrets ring, or one only encrypted with, reads no secret.
    assert.deepEqual(
      buckets({
        procedure: "command",
        keys: [
          { ring: "jwt", name: "access", use: "sign" },
          { ...secret, use: "encrypt" },
        ],
      }),
      [],
    );
    const gateway = (commands) => ({ procedure: "command-gateway", commands });
    assert.deepEqual(buckets(gateway([{ name: "a", privileges: ["x"] }])), [
      `gs://roles ${member}`,
    ]);
    // No lookup without a required privilege, or on a route that isn't strict.
    assert.deepEqual(
      buckets(
        gateway([
          { name: "a", privileges: "none" },
          { name: "b" },
          { name: "c", privileges: ["x"], protection: "none" },
        ]),
      ),
      [],
    );
    // The runtime identity's grants ride along with its other bindings.
    assert.equal(
      callerBindings({
        procedure: "command",
        keys: [secret],
        buckets: {
          secretBucket: "secrets",
          secretBucketKeyRing: "secrets-bucket",
        },
        cloudRun: { serviceAccount: runtime },
        serviceName: "own-service",
        region: "us-east1",
        project: "blossm-dev",
      }).filter(({ entrypoint }) => entrypoint == "bash").length,
      1,
    );
  });

  it("leaves the event store to its own bindings", () => {
    assert.deepEqual(
      rendered({
        procedure: "event-store",
        domain: "session",
        service: "core",
      }),
      [],
    );
  });
});
