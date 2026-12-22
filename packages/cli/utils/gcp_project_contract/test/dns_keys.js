import assert from "node:assert/strict";

import {
  capabilities,
  changes,
  changesFor,
  declaredKeys,
  dnsAndKeys,
  dnsName,
  fixed,
  gateways,
  keyShapes,
  names,
  sharedKeys,
  slices,
  withRole,
  zoneName,
  zoneOf,
} from "../index.js";

const P = "example-project";
const R = "us-east1";
const B = `serviceAccount:blossm-build@${P}.iam.gserviceaccount.com`;
const O = "user:operator@example.test";
const OTHER = "user:someone-else@example.test";
const facts = {
  ...fixed({ project: P, region: R }),
  account: "operator@example.test",
};
const ZONE = "example-development";
const DOMAIN = "development.example.test";
const zone = { name: ZONE, domain: DOMAIN };
const keys = [
  { location: "global", ring: "jwt", name: "access" },
  { location: "global", ring: "jwt", name: "challenge" },
  { location: "us-east1", ring: "audit", name: "access" },
];
const all = () => dnsAndKeys({ zone, keys });
const ring = `projects/${P}/locations/global/keyRings/jwt`;
const found = {
  zone: () => ({
    name: ZONE,
    dnsName: `${DOMAIN}.`,
    visibility: "public",
    dnssecConfig: { state: "on" },
  }),
  key: () => ({
    name: `${ring}/cryptoKeys/access`,
    purpose: "ASYMMETRIC_SIGN",
    versionTemplate: { algorithm: "PQ_SIGN_ML_DSA_65" },
  }),
};
const READY = undefined;
const decided = (row, answer) => {
  const [status, detail, actions] = row.decide(answer, facts) ?? [];
  return status ? [status, detail, ...(actions ? [actions] : [])] : READY;
};
const admin = (...members) => ({ role: "roles/dns.admin", members });

describe("What procedures share by name: a zone and the keys they sign with", () => {
  describe("the names", () => {
    it("holds a zone to Cloud DNS's own rule, of 1 to 63 characters, and a domain to lower case", () => {
      for (const name of ["a", "z9", "blossm-development", "a".repeat(63)])
        assert(zoneName.test(name), name);
      for (const name of [
        "",
        "9a",
        "-a",
        "a-",
        "A",
        "a.b",
        "a_b",
        "a".repeat(64),
        "a\n",
      ])
        assert(!zoneName.test(name), name);
      assert(dnsName.test("development.example.test"));
      for (const name of ["example", "Example.test", "a..b", "a.b.", "-a.b"])
        assert(!dnsName.test(name), name);
      assert.deepEqual(zoneOf(zone), zone);
      for (const [given, message] of [
        [{ name: ZONE, domain: "Example.test" }, /^config\.yaml's network/],
        [{ name: ZONE }, /^config\.yaml's network/],
        [
          { name: "Sentinel-Zone", domain: DOMAIN },
          /^config\.yaml vendors\.cloud\.gcp\.dnsZones\.<env> must name the Cloud DNS zone of development\.example\.test: 1 to 63 lower case/,
        ],
        [{ domain: DOMAIN }, /vendors\.cloud\.gcp\.dnsZones\.<env> must name/],
        [
          { name: 7, domain: DOMAIN },
          /vendors\.cloud\.gcp\.dnsZones\.<env> must name/,
        ],
      ])
        assert.throws(
          () => zoneOf(given),
          (error) =>
            message.test(error.message) && !error.message.includes("Sentinel"),
        );
      assert.deepEqual(gateways, [
        "command-gateway",
        "fact-gateway",
        "view-gateway",
      ]);
    });

    it("has one shape for a key that signs or verifies, and another for one that encrypts or decrypts", () => {
      assert.deepEqual(Object.keys(keyShapes), [
        "sign",
        "verify",
        "encrypt",
        "decrypt",
      ]);
      assert.deepEqual(keyShapes.sign, {
        purpose: "ASYMMETRIC_SIGN",
        algorithm: "PQ_SIGN_ML_DSA_65",
        create: [
          "--purpose=asymmetric-signing",
          "--default-algorithm=pq-sign-ml-dsa-65",
        ],
      });
      assert.equal(keyShapes.verify, keyShapes.sign);
      assert.equal(keyShapes.encrypt, keyShapes.decrypt);
      assert.notEqual(keyShapes.encrypt, keyShapes.sign);
    });
  });

  describe("the keys procedures declare", () => {
    it("takes each as a deployment does, under `global` unless it says where", () => {
      assert.deepEqual(declaredKeys(undefined, "a"), []);
      assert.deepEqual(declaredKeys(null, "a"), []);
      assert.deepEqual(
        declaredKeys(
          [
            { ring: "jwt", name: "access", use: "sign", more: "ignored" },
            { ring: "e_1", name: "K-2", location: "us-east1", use: "decrypt" },
          ],
          "a",
        ),
        [
          { ring: "jwt", name: "access", location: "global", use: "sign" },
          { ring: "e_1", name: "K-2", location: "us-east1", use: "decrypt" },
        ],
      );
    });

    it("refuses one that is not, by where it is and never by what it says", () => {
      const SAID = "Sentinel Value";
      for (const [given, message] of [
        [{ ring: "jwt" }, "at: keys must be a list."],
        ["jwt", "at: keys must be a list."],
        [[SAID], "at: keys[0] must be a ring, a name and a use."],
        [[null], "at: keys[0] must be a ring, a name and a use."],
        [[[]], "at: keys[0] must be a ring, a name and a use."],
        [
          [
            { ring: "jwt", name: "access", use: "sign" },
            { name: "b", use: "sign" },
          ],
          "at: keys[1].ring must be 1 to 63 letters, digits, dashes and underscores, not starting with a dash.",
        ],
        [
          [{ ring: SAID, name: "access", use: "sign" }],
          "at: keys[0].ring must be 1 to 63 letters, digits, dashes and underscores, not starting with a dash.",
        ],
        [
          [{ ring: "jwt", name: "a".repeat(64), use: "sign" }],
          "at: keys[0].name must be 1 to 63 letters, digits, dashes and underscores, not starting with a dash.",
        ],
        [
          [{ ring: "jwt", name: ["access"], use: "sign" }],
          "at: keys[0].name must be 1 to 63 letters, digits, dashes and underscores, not starting with a dash.",
        ],
        [
          [{ ring: "jwt", name: "access", location: "US", use: "sign" }],
          "at: keys[0].location must be a Cloud KMS location, such as us-east1.",
        ],
        [
          [{ ring: "jwt", name: "access", location: "", use: "sign" }],
          "at: keys[0].location must be a Cloud KMS location, such as us-east1.",
        ],
        [
          [{ ring: "jwt", name: "access", location: null, use: "sign" }],
          "at: keys[0].location must be a Cloud KMS location, such as us-east1.",
        ],
        [
          [{ ring: "jwt", name: "access" }],
          "at: keys[0].use must be one of sign, verify, encrypt, decrypt.",
        ],
        [
          [{ ring: "jwt", name: "access", use: SAID }],
          "at: keys[0].use must be one of sign, verify, encrypt, decrypt.",
        ],
        [
          [{ ring: "jwt", name: "access", use: "toString" }],
          "at: keys[0].use must be one of sign, verify, encrypt, decrypt.",
        ],
      ])
        assert.throws(
          () => declaredKeys(given, "at"),
          (error) => error.message == message,
          message,
        );
    });

    it("gives the signing keys of several procedures once each, by location, ring and name", () => {
      assert.deepEqual(
        sharedKeys([
          {
            at: "gateway",
            keys: [{ ring: "jwt", name: "access", use: "verify" }],
          },
          {
            at: "command",
            keys: [
              { ring: "jwt", name: "challenge", use: "sign" },
              {
                ring: "audit",
                name: "access",
                location: "us-east1",
                use: "sign",
              },
              { ring: "jwt", name: "access", use: "sign" },
              { ring: "b", name: "z", use: "verify" },
              { ring: "b", name: "Z", use: "verify" },
              { ring: "email", name: "address", use: "encrypt" },
              { ring: "secrets-bucket", name: "mail", use: "decrypt" },
            ],
          },
          { at: "store" },
        ]),
        [
          { location: "global", ring: "b", name: "Z" },
          { location: "global", ring: "b", name: "z" },
          { location: "global", ring: "jwt", name: "access" },
          { location: "global", ring: "jwt", name: "challenge" },
          { location: "us-east1", ring: "audit", name: "access" },
        ],
      );
      assert.deepEqual(sharedKeys([]), []);
    });

    it("refuses a key that is to sign and to encrypt, and one that signs in the ring of the stored secrets", () => {
      const BOTH =
        "signs or verifies with a key another entry encrypts or decrypts with: a key is of one purpose, for good.";
      for (const [signing, other] of [
        ["sign", "encrypt"],
        ["sign", "decrypt"],
        ["verify", "encrypt"],
        ["verify", "decrypt"],
      ]) {
        assert.throws(
          () =>
            sharedKeys([
              {
                at: "one",
                keys: [{ ring: "jwt", name: "access", use: other }],
              },
              {
                at: "two",
                keys: [
                  { ring: "jwt", name: "other", use: "sign" },
                  { ring: "jwt", name: "access", use: signing },
                ],
              },
            ]),
          (error) => error.message == `two: keys[1].use ${BOTH}`,
        );
        // In another place, or another ring, it is another key.
        for (const elsewhere of [{ location: "us-east1" }, { ring: "other" }])
          assert.deepEqual(
            sharedKeys([
              {
                at: "one",
                keys: [
                  { ring: "jwt", name: "access", use: other, ...elsewhere },
                  { ring: "jwt", name: "access", use: signing },
                ],
              },
            ]),
            [{ location: "global", ring: "jwt", name: "access" }],
          );
      }
      for (const use of ["sign", "verify"])
        for (const location of [undefined, "us-east1"])
          assert.throws(
            () =>
              sharedKeys([
                {
                  at: "one",
                  keys: [
                    {
                      ring: "secrets-bucket",
                      name: "k",
                      use,
                      ...(location && { location }),
                    },
                  ],
                },
              ]),
            (error) =>
              error.message ==
              "one: keys[0].ring is secrets-bucket, which holds the keys of stored secrets alone: a key that signs or verifies is kept in another ring.",
          );
      // Nor in the ring a deployment makes for an event store among them,
      // whatever the key is called: its keys are the deployment's.
      const store = names.blockRing(
        names.service({
          region: R,
          operationName: "bird-animals-event-store",
          operationHash: "abc123",
        }),
      );
      assert.equal(
        store,
        "us-east1-bird-animals-event-store-abc123-blockchain",
      );
      for (const name of ["producer", "private", "another"])
        for (const use of ["sign", "verify"])
          assert.throws(
            () =>
              sharedKeys(
                [
                  {
                    at: "one",
                    keys: [{ ring: "jwt", name: "a", use: "sign" }],
                  },
                  { at: "two", keys: [{ ring: store, name, use }] },
                ],
                { reserved: ["other-blockchain", store] },
              ),
            (error) =>
              error.message ==
              "two: keys[0].ring is the key ring a deployment makes for an event store's own keys: a key that signs or verifies is kept in another ring.",
          );
      // A ring of that name elsewhere than `global` is another ring, one
      // that encrypts there is the deployment's, and with no such store
      // among the procedures the ring is anyone's.
      assert.deepEqual(
        sharedKeys(
          [
            {
              at: "one",
              keys: [
                {
                  ring: store,
                  name: "producer",
                  location: "us-east1",
                  use: "sign",
                },
                { ring: store, name: "private", use: "encrypt" },
              ],
            },
          ],
          { reserved: [store] },
        ),
        [{ location: "us-east1", ring: store, name: "producer" }],
      );
      assert.deepEqual(
        sharedKeys([
          { at: "one", keys: [{ ring: store, name: "producer", use: "sign" }] },
        ]),
        [{ location: "global", ring: store, name: "producer" }],
      );
      // What is malformed is refused before anything else is said of it.
      assert.throws(
        () => sharedKeys([{ at: "one", keys: [{ ring: "jwt", name: "a" }] }]),
        /^Error: one: keys\[0\]\.use must be/,
      );
    });
  });

  describe("the rows", () => {
    it("are the zone, the role on it, and each ring with its keys after it, under names no other slice has", () => {
      const { rows, actions } = all();
      assert.deepEqual(Object.keys(rows), [
        "dns:zone",
        "dns:zoneAdmin",
        "kms:ring:global/jwt",
        "kms:key:global/jwt/access",
        "kms:key:global/jwt/challenge",
        "kms:ring:us-east1/audit",
        "kms:key:us-east1/audit/access",
      ]);
      assert.deepEqual(Object.keys(actions), Object.keys(rows));
      for (const [id, row] of Object.entries(rows)) {
        assert.equal(row.id, id);
        assert.equal(actions[id].row, id);
        assert(/^(dns|kms):/.test(id));
        assert.equal(capabilities[row.capability], "bootstrap");
        for (const { rows: others, actions: theirs } of Object.values(slices)) {
          assert(!Object.hasOwn(others, id));
          assert(!Object.hasOwn(theirs, id));
        }
      }
      assert.deepEqual(
        Object.values(rows).map((row) => [
          row.capability,
          row.what(facts),
          row.read(facts).join(" "),
          row.needs,
          row.of,
        ]),
        [
          [
            "dnsZone",
            `DNS zone ${ZONE}`,
            `dns managed-zones describe ${ZONE}`,
            "dns.googleapis.com",
            undefined,
          ],
          [
            "buildZoneAdmin",
            "build identity administers the zone",
            `dns managed-zones get-iam-policy ${ZONE}`,
            "dns.googleapis.com",
            "dns:zone",
          ],
          [
            "applicationKeys",
            "key ring jwt",
            "kms keyrings describe jwt --location=global",
            "cloudkms.googleapis.com",
            undefined,
          ],
          [
            "applicationKeys",
            "key jwt/access",
            "kms keys describe access --keyring=jwt --location=global",
            "cloudkms.googleapis.com",
            "kms:ring:global/jwt",
          ],
          [
            "applicationKeys",
            "key jwt/challenge",
            "kms keys describe challenge --keyring=jwt --location=global",
            "cloudkms.googleapis.com",
            "kms:ring:global/jwt",
          ],
          [
            "applicationKeys",
            "key ring audit in us-east1",
            "kms keyrings describe audit --location=us-east1",
            "cloudkms.googleapis.com",
            undefined,
          ],
          [
            "applicationKeys",
            "key audit/access in us-east1",
            "kms keys describe access --keyring=audit --location=us-east1",
            "cloudkms.googleapis.com",
            "kms:ring:us-east1/audit",
          ],
        ],
      );
      // A thing that is not there is made by its one action.
      assert.equal(rows["dns:zone"].absent, "dns:zone");
      assert.equal(rows["dns:zoneAdmin"].absent, undefined);
      assert.equal(rows["kms:ring:global/jwt"].absent, "kms:ring:global/jwt");
      assert.equal(
        rows["kms:key:global/jwt/access"].absent,
        "kms:key:global/jwt/access",
      );
    });

    it("are none where there is no zone and no key", () => {
      for (const given of [undefined, {}, { keys: [] }]) {
        const { rows, actions, manifest } = dnsAndKeys(given);
        assert.deepEqual([rows, actions, manifest(facts)], [{}, {}, []]);
      }
      assert.deepEqual(Object.keys(dnsAndKeys({ zone }).rows), [
        "dns:zone",
        "dns:zoneAdmin",
      ]);
      assert.deepEqual(
        Object.keys(dnsAndKeys({ keys: keys.slice(0, 1) }).rows),
        ["kms:ring:global/jwt", "kms:key:global/jwt/access"],
      );
    });

    it("refuses a zone or a key that is not a name of its kind", () => {
      assert.throws(() =>
        dnsAndKeys({ zone: { name: "Zone", domain: DOMAIN } }),
      );
      for (const key of [
        { location: "global", ring: "jwt", name: "a b" },
        { location: "global", ring: "jwt/x", name: "access" },
        { location: "global", ring: "jwt", name: "--project=x" },
        { location: "global ", ring: "jwt", name: "access" },
        { ring: "jwt", name: "access" },
        { location: "global", ring: "secrets-bucket", name: "access" },
        { location: "global", ring: "jwt" },
      ])
        assert.throws(
          () => dnsAndKeys({ keys: [key] }),
          /^Error: That is not a key project setup makes\.$/,
        );
    });

    it("hold a zone to its name, its domain with one dot after it, public and signed", () => {
      const row = all().rows["dns:zone"];
      assert.equal(decided(row, found.zone()), READY);
      for (const [change, detail] of [
        [{ name: "another" }, "not the zone asked for"],
        [{ dnsName: DOMAIN }, `not the zone of ${DOMAIN}`],
        [{ dnsName: `${DOMAIN}..` }, `not the zone of ${DOMAIN}`],
        [{ dnsName: "example.test." }, `not the zone of ${DOMAIN}`],
        [{ dnsName: `${DOMAIN.toUpperCase()}.` }, `not the zone of ${DOMAIN}`],
        [{ visibility: "private" }, "not public"],
        [{ visibility: "PUBLIC" }, "not public"],
        [{ dnssecConfig: { state: "off" } }, "DNSSEC is not on"],
        [{ dnssecConfig: { state: "transfer" } }, "DNSSEC is not on"],
        [
          {
            name: "x",
            dnsName: "y.",
            visibility: "private",
            dnssecConfig: { state: "off" },
          },
          `not the zone asked for, not the zone of ${DOMAIN}, not public, DNSSEC is not on`,
        ],
      ])
        assert.deepEqual(decided(row, { ...found.zone(), ...change }), [
          "DRIFT",
          detail,
        ]);
    });

    it("say UNKNOWN, never DRIFT, of what a zone's answer leaves unsaid or says as another kind of value", () => {
      const row = all().rows["dns:zone"];
      for (const [change, unsaid] of [
        [{ name: undefined }, "name"],
        [{ dnsName: undefined }, "DNS name"],
        [{ visibility: undefined }, "visibility"],
        [{ dnssecConfig: undefined }, "DNSSEC state"],
        [{ dnssecConfig: {} }, "DNSSEC state"],
        [{ dnssecConfig: "on" }, "DNSSEC state"],
        [{ dnssecConfig: ["on"] }, "DNSSEC state"],
        [{ dnssecConfig: { state: true } }, "DNSSEC state"],
        [{ visibility: ["public"] }, "visibility"],
        [{ dnsName: null }, "DNS name"],
        [
          { name: 1, dnsName: 2, visibility: 3, dnssecConfig: 4 },
          "name, DNS name, visibility, DNSSEC state",
        ],
      ])
        assert.deepEqual(decided(row, { ...found.zone(), ...change }), [
          "UNKNOWN",
          `the answer does not say its ${unsaid}`,
        ]);
      // What is wrong is said before what is unsaid.
      assert.deepEqual(
        decided(row, {
          ...found.zone(),
          visibility: "private",
          name: undefined,
        }),
        ["DRIFT", "not public"],
      );
      for (const answer of [null, [], "zone", 7, true])
        assert.deepEqual(decided(row, answer), [
          "UNKNOWN",
          "the answer is not in the form expected",
        ]);
    });

    it("count the build identity's role on the zone only where it is held outright", () => {
      const row = all().rows["dns:zoneAdmin"];
      const MISSING = ["MISSING", "lacks roles/dns.admin", "dns:zoneAdmin"];
      assert.equal(decided(row, { bindings: [admin(OTHER, B)] }), READY);
      // Of a zone that is still to be made, no policy is read.
      assert.deepEqual(decided(row, undefined), MISSING);
      assert.deepEqual(decided(row, {}), MISSING);
      assert.deepEqual(decided(row, { bindings: [admin(OTHER)] }), MISSING);
      assert.deepEqual(
        decided(row, {
          bindings: [
            { ...admin(B), condition: { title: "t", expression: "true" } },
          ],
        }),
        MISSING,
      );
      // Beside one held under a condition, the one held outright counts.
      assert.equal(
        decided(row, {
          bindings: [
            { ...admin(B), condition: { title: "t", expression: "true" } },
            admin(B),
          ],
        }),
        READY,
      );
      // By the build identity's own address, and no other.
      assert.deepEqual(
        decided(row, {
          bindings: [
            admin(`serviceAccount:blossm-build@other.iam.gserviceaccount.com`),
          ],
        }),
        MISSING,
      );
    });

    it("say DRIFT of a zone's policy that is open to everyone, or gives the build identity another role", () => {
      const row = all().rows["dns:zoneAdmin"];
      for (const everyone of ["allUsers", "allAuthenticatedUsers"])
        assert.deepEqual(
          decided(row, {
            bindings: [
              admin(B),
              { role: "roles/dns.reader", members: [everyone] },
            ],
          }),
          ["DRIFT", "its policy is open to the public"],
        );
      for (const condition of [undefined, { expression: "true" }])
        assert.deepEqual(
          decided(row, {
            bindings: [
              admin(B),
              {
                role: "roles/dns.peer",
                members: [B],
                ...(condition && { condition }),
              },
              { role: "roles/owner", members: [B] },
              { role: "roles/editor", members: [OTHER, O] },
            ],
          }),
          ["DRIFT", "the build identity holds roles/dns.peer, roles/owner"],
        );
      // Stray before missing: nothing is given to a policy that conflicts.
      assert.deepEqual(
        decided(row, { bindings: [{ role: "roles/dns.peer", members: [B] }] }),
        ["DRIFT", "the build identity holds roles/dns.peer"],
      );
    });

    it("say UNKNOWN of a policy that is not in the form of one", () => {
      const row = all().rows["dns:zoneAdmin"];
      for (const policy of [
        null,
        [],
        "policy",
        { bindings: "all" },
        { bindings: [admin(B), "binding"] },
        { bindings: [{ role: "roles/dns.admin", members: B }] },
        { bindings: [{ role: 7, members: [B] }] },
        { bindings: [{ ...admin(B), condition: "none" }] },
        { bindings: [{ ...admin(B), condition: {} }] },
        { bindings: [{ role: "roles/dns.admin" }] },
      ])
        assert.deepEqual(decided(row, policy), [
          "UNKNOWN",
          "the answer is not in the form expected",
        ]);
    });

    it("hold a ring and a key to their whole names in this project, and a key to its purpose and algorithm", () => {
      const { rows } = all();
      const ringRow = rows["kms:ring:global/jwt"];
      const keyRow = rows["kms:key:global/jwt/access"];
      assert.equal(decided(ringRow, { name: ring }), READY);
      assert.equal(decided(keyRow, found.key()), READY);
      for (const name of [
        `projects/another/locations/global/keyRings/jwt`,
        `projects/${P}/locations/us-east1/keyRings/jwt`,
        `projects/${P}/locations/global/keyRings/jwt2`,
        `${ring}/cryptoKeys/access`,
        "jwt",
      ])
        assert.deepEqual(decided(ringRow, { name }), [
          "DRIFT",
          "not this project's key ring",
        ]);
      for (const [change, detail] of [
        [{ name: `${ring}/cryptoKeys/other` }, "not this project's key"],
        [{ name: ring }, "not this project's key"],
        [
          {
            name: `projects/another/locations/global/keyRings/jwt/cryptoKeys/access`,
          },
          "not this project's key",
        ],
        [{ purpose: "ENCRYPT_DECRYPT" }, "its purpose is not ASYMMETRIC_SIGN"],
        [
          { purpose: "ASYMMETRIC_DECRYPT" },
          "its purpose is not ASYMMETRIC_SIGN",
        ],
        [
          { versionTemplate: { algorithm: "EC_SIGN_P256_SHA256" } },
          "its algorithm is not PQ_SIGN_ML_DSA_65",
        ],
        [
          { versionTemplate: { algorithm: "PQ_SIGN_ML_DSA_87" } },
          "its algorithm is not PQ_SIGN_ML_DSA_65",
        ],
        [
          { purpose: "MAC", versionTemplate: { algorithm: "HMAC_SHA256" } },
          "its purpose is not ASYMMETRIC_SIGN, its algorithm is not PQ_SIGN_ML_DSA_65",
        ],
      ])
        assert.deepEqual(decided(keyRow, { ...found.key(), ...change }), [
          "DRIFT",
          detail,
        ]);
      // The other key of the ring, and the one elsewhere, are their own.
      assert.equal(
        decided(rows["kms:key:global/jwt/challenge"], {
          ...found.key(),
          name: `${ring}/cryptoKeys/challenge`,
        }),
        READY,
      );
      assert.equal(
        decided(rows["kms:key:us-east1/audit/access"], {
          ...found.key(),
          name: `projects/${P}/locations/us-east1/keyRings/audit/cryptoKeys/access`,
        }),
        READY,
      );
      assert.deepEqual(
        decided(rows["kms:key:us-east1/audit/access"], found.key()),
        ["DRIFT", "not this project's key"],
      );
    });

    it("say UNKNOWN, never DRIFT, of what a ring's or a key's answer leaves unsaid, and MISSING of a key whose ring is still to be made", () => {
      const { rows } = all();
      const ringRow = rows["kms:ring:global/jwt"];
      const keyRow = rows["kms:key:global/jwt/access"];
      for (const answer of [{}, { name: 7 }, { name: [ring] }])
        assert.deepEqual(decided(ringRow, answer), [
          "UNKNOWN",
          "the answer does not say its name",
        ]);
      for (const [change, unsaid] of [
        [{ name: undefined }, "name"],
        [{ purpose: undefined }, "purpose"],
        [{ versionTemplate: undefined }, "algorithm"],
        [{ versionTemplate: {} }, "algorithm"],
        [{ versionTemplate: "PQ_SIGN_ML_DSA_65" }, "algorithm"],
        [{ purpose: ["ASYMMETRIC_SIGN"] }, "purpose"],
        [
          { name: null, purpose: 1, versionTemplate: [] },
          "name, purpose, algorithm",
        ],
      ])
        assert.deepEqual(decided(keyRow, { ...found.key(), ...change }), [
          "UNKNOWN",
          `the answer does not say its ${unsaid}`,
        ]);
      for (const answer of [null, [], "key", 7])
        for (const row of [ringRow, keyRow])
          assert.deepEqual(decided(row, answer), [
            "UNKNOWN",
            "the answer is not in the form expected",
          ]);
      assert.deepEqual(decided(keyRow, undefined), [
        "MISSING",
        "not there",
        "kms:key:global/jwt/access",
      ]);
    });
  });

  describe("the actions", () => {
    const { actions } = all();
    const argv = (id, ...rest) => actions[id].argv(facts, ...rest).join(" ");

    it("make the zone public and signed, each ring, and each key to sign with the one algorithm", () => {
      assert.equal(
        argv("dns:zone"),
        `dns managed-zones create ${ZONE} --dns-name=${DOMAIN}. --visibility=public --dnssec-state=on`,
      );
      assert.equal(
        argv("kms:ring:global/jwt"),
        "kms keyrings create jwt --location=global",
      );
      assert.equal(
        argv("kms:ring:us-east1/audit"),
        "kms keyrings create audit --location=us-east1",
      );
      assert.equal(
        argv("kms:key:global/jwt/challenge"),
        "kms keys create challenge --keyring=jwt --location=global --purpose=asymmetric-signing --default-algorithm=pq-sign-ml-dsa-65",
      );
      assert.equal(
        argv("kms:key:us-east1/audit/access"),
        "kms keys create access --keyring=audit --location=us-east1 --purpose=asymmetric-signing --default-algorithm=pq-sign-ml-dsa-65",
      );
      assert.deepEqual(
        Object.values(actions).map(({ kind, asks }) => [kind, asks]),
        [
          ["gcloud", "roles/dns.admin"],
          ["zone-policy", "roles/dns.admin"],
          ["gcloud", "roles/cloudkms.admin"],
          ["gcloud", "roles/cloudkms.admin"],
          ["gcloud", "roles/cloudkms.admin"],
          ["gcloud", "roles/cloudkms.admin"],
          ["gcloud", "roles/cloudkms.admin"],
        ],
      );
      for (const { does } of Object.values(actions))
        assert(!/@|serviceAccount:|user:/.test(does), does);
    });

    it("give the one role by the zone's own policy, read and then set from a file", () => {
      const action = actions["dns:zoneAdmin"];
      assert.equal(action.who, "build");
      assert.equal(
        action.read(facts).join(" "),
        `dns managed-zones get-iam-policy ${ZONE}`,
      );
      assert.equal(
        argv("dns:zoneAdmin", B, "/a/file"),
        `dns managed-zones set-iam-policy ${ZONE} --policy-file=/a/file`,
      );
      assert.deepEqual(action.merged({ etag: "e" }, B), {
        policy: { etag: "e", bindings: [admin(B)] },
      });
      assert.equal(action.merged({ bindings: [] }, B), undefined);
    });

    it("are all setup may do for them, after what it may do to any project", () => {
      const every = changesFor({ zone, keys });
      assert.deepEqual(Object.keys(every), [
        ...Object.keys(changes),
        ...Object.keys(actions),
      ]);
      assert.deepEqual(changesFor(undefined), changes);
      assert.deepEqual(changesFor({}), changes);
    });
  });

  describe("a policy as it is to be set", () => {
    const policy = () => ({
      version: 3,
      etag: "BwXyz=",
      auditConfigs: [{ service: "dns.googleapis.com" }],
      bindings: [
        { role: "roles/dns.reader", members: [OTHER] },
        { ...admin(B, OTHER), condition: { title: "t", expression: "true" } },
        admin(OTHER),
      ],
    });

    it("is all of what was read, with the member added once to the binding that has no condition", () => {
      const read = policy();
      const kept = structuredClone(read);
      const { policy: next } = withRole(read, B, "roles/dns.admin");
      assert.deepEqual(next, {
        ...kept,
        bindings: [kept.bindings[0], kept.bindings[1], admin(OTHER, B)],
      });
      // What was read is not changed by it.
      assert.deepEqual(read, kept);
      // With none of the role, or none at all, it has a binding of its own.
      assert.deepEqual(
        withRole(
          { ...policy(), bindings: kept.bindings.slice(0, 2) },
          B,
          "roles/dns.admin",
        ).policy.bindings,
        [kept.bindings[0], kept.bindings[1], admin(B)],
      );
      assert.deepEqual(
        withRole({ etag: "e", version: 1 }, B, "roles/dns.admin"),
        {
          policy: { etag: "e", version: 1, bindings: [admin(B)] },
        },
      );
    });

    it("is not made where the member holds the role, or the answer is no policy or carries no etag", () => {
      assert.deepEqual(
        withRole(
          { etag: "e", bindings: [admin(OTHER, B)] },
          B,
          "roles/dns.admin",
        ),
        { held: true },
      );
      for (const answer of [
        undefined,
        null,
        [],
        "policy",
        {},
        { bindings: [] },
        { etag: "", bindings: [] },
        { etag: 7, bindings: [] },
        { etag: "e", bindings: "all" },
        { etag: "e", bindings: [{ role: "roles/dns.admin", members: B }] },
        { etag: "e", bindings: [{ ...admin(OTHER), condition: "none" }] },
      ])
        assert.equal(withRole(answer, B, "roles/dns.admin"), undefined);
    });
  });

  describe("what whoever runs setup holds", () => {
    const { authority, roles } = all();
    const held = (...given) => ({
      bindings: given.map((role) => ({ role, members: [O] })),
    });
    const asked = (planned, policy = {}) =>
      authority.decide(policy, {
        ...facts,
        changing: !!planned.length,
        planned,
      });

    it("is the first role for any change, the zone's for the zone or its policy, and the keys' for a ring or a key", () => {
      assert.deepEqual(roles, [
        "roles/browser",
        "roles/dns.admin",
        "roles/cloudkms.admin",
      ]);
      assert.equal(authority.what(), "slice 6 setup authority");
      assert.equal(
        authority.read(facts).join(" "),
        `projects get-iam-policy ${P}`,
      );
      for (const [planned, lacks] of [
        [["dns:zone"], "roles/browser, roles/dns.admin"],
        [["dns:zoneAdmin"], "roles/browser, roles/dns.admin"],
        [["dns:zone", "dns:zoneAdmin"], "roles/browser, roles/dns.admin"],
        [["kms:ring:global/jwt"], "roles/browser, roles/cloudkms.admin"],
        [
          ["kms:key:us-east1/audit/access"],
          "roles/browser, roles/cloudkms.admin",
        ],
        [
          ["dns:zoneAdmin", "kms:key:global/jwt/access"],
          "roles/browser, roles/dns.admin, roles/cloudkms.admin",
        ],
        // What another slice is to change asks nothing here.
        [
          ["dns:zone", "secretsRing", "registry"],
          "roles/browser, roles/dns.admin",
        ],
      ])
        assert.deepEqual(asked(planned), ["MISSING", `lacks ${lacks}`]);
      assert.equal(
        asked(["dns:zone"], held("roles/browser", "roles/dns.admin")),
        undefined,
      );
      assert.deepEqual(
        asked(
          ["kms:ring:global/jwt"],
          held("roles/browser", "roles/dns.admin"),
        ),
        ["MISSING", "lacks roles/cloudkms.admin"],
      );
      // Under a condition, or another's, it is not held.
      assert.deepEqual(
        asked(["dns:zone"], {
          bindings: [
            { role: "roles/browser", members: [O] },
            {
              role: "roles/dns.admin",
              members: [O],
              condition: { expression: "true" },
            },
            {
              role: "roles/dns.admin",
              members: [OTHER, "group:all@example.test"],
            },
          ],
        }),
        ["MISSING", "lacks roles/dns.admin"],
      );
    });

    it("is asked for only while something of this is to change, and proves nothing from what is no policy", () => {
      assert.deepEqual(asked([]), [
        "READY",
        "not needed: there is nothing to change",
      ]);
      assert.deepEqual(
        authority.decide(
          {},
          { ...facts, changing: false, planned: ["registry"] },
        ),
        ["READY", "not needed: there is nothing to change"],
      );
      for (const policy of [
        null,
        "policy",
        { bindings: [{ role: "roles/browser", members: O }] },
      ])
        assert.deepEqual(asked(["dns:zone"], policy), [
          "UNKNOWN",
          "the answer is not in the form expected",
        ]);
    });
  });

  it("says every ring and key that is asked for, with its purpose and algorithm, and nothing else", () => {
    assert.deepEqual(all().manifest(facts), [
      "Permanent KMS resources:",
      `  ring projects/${P}/locations/global/keyRings/jwt`,
      `  key  projects/${P}/locations/global/keyRings/jwt/cryptoKeys/access purpose ASYMMETRIC_SIGN algorithm PQ_SIGN_ML_DSA_65`,
      `  key  projects/${P}/locations/global/keyRings/jwt/cryptoKeys/challenge purpose ASYMMETRIC_SIGN algorithm PQ_SIGN_ML_DSA_65`,
      `  ring projects/${P}/locations/us-east1/keyRings/audit`,
      `  key  projects/${P}/locations/us-east1/keyRings/audit/cryptoKeys/access purpose ASYMMETRIC_SIGN algorithm PQ_SIGN_ML_DSA_65`,
    ]);
    assert.deepEqual(dnsAndKeys({ zone }).manifest(facts), []);
  });
});
