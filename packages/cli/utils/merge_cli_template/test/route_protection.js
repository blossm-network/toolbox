import assert from "node:assert/strict";
import checkRouteProtection from "../src/route_protection.js";

describe("A gateway route's privileges", () => {
  for (const [block, key] of [
    ["commands", "privileges"],
    ["facts", "privileges"],
    ["views", "permissions"],
  ])
    for (const protection of ["none", "context"])
      it(`refuses ${key} on a ${block} route with protection ${protection}`, () =>
        assert.throws(
          () =>
            checkRouteProtection({
              [block]: [{ name: "open", protection, [key]: ["admin"] }],
            }),
          {
            message: `blossm.yaml ${block} route "open" sets ${key} but is not strictly protected, so they would be ignored. Remove its protection or its ${key}.`,
          },
        ));

  it("lets strict routes and routes without privileges through", () => {
    checkRouteProtection({});
    checkRouteProtection({
      commands: [
        { name: "a", privileges: ["admin"] },
        { name: "b", protection: "strict", privileges: "none" },
        { name: "c", protection: "none" },
        { name: "d", protection: "context", context: "group" },
      ],
    });
  });
});
