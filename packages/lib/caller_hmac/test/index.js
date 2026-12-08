import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import callerHmac from "../index.js";

const secret = "some-secret";
const named = (text) =>
  createHmac("sha256", secret).update(`blossm.caller\n${text}`).digest("hex");

describe("Caller hmac", () => {
  const caller = callerHmac({ secret });

  it("names an IPv4 address by the hash of the whole address", () => {
    assert.equal(caller("203.0.113.7"), named("ipv4:203.0.113.7"));
    assert.match(caller("203.0.113.7"), /^[0-9a-f]{64}$/);
    assert.notEqual(caller("203.0.113.7"), caller("203.0.113.8"));
  });

  it("matches a vector worked out by hand", () => {
    assert.equal(
      callerHmac({ secret: "key" })("192.0.2.1"),
      "291f33776f0af653e6e329e6156ffc6495cc73af45ec8385528dd10d7c46296d",
    );
  });

  it("names every spelling of one IPv6 address alike", () => {
    const expected = named("ipv6/64:2001:0db8:0000:0001");
    for (const spelling of [
      "2001:db8:0:1::5",
      "2001:0db8:0000:0001:0000:0000:0000:0005",
      "2001:DB8:0:1:0:0:0:5",
      "2001:db8:0:1::5%eth0",
      "2001:db8:0:1::0.0.0.5",
    ])
      assert.equal(caller(spelling), expected, spelling);
  });

  it("names every address of one /64 alike, and another /64 otherwise", () => {
    assert.equal(caller("2001:db8:0:1::5"), caller("2001:db8:0:1:ffff::9"));
    assert.notEqual(caller("2001:db8:0:1::5"), caller("2001:db8:0:2::5"));
    assert.equal(caller("::1"), named("ipv6/64:0000:0000:0000:0000"));
    assert.equal(caller("2001:db8::"), named("ipv6/64:2001:0db8:0000:0000"));
  });

  it("names an IPv4 address carried in an IPv6 one as that IPv4 address", () => {
    assert.equal(caller("::ffff:203.0.113.7"), caller("203.0.113.7"));
    assert.equal(caller("::ffff:cb00:7107"), caller("203.0.113.7"));
  });

  it("never names an IPv4 address as an IPv6 one is", () => {
    assert.notEqual(caller("0.0.0.1"), caller("::1"));
  });

  it("names nothing when there is no one address", () => {
    for (const none of [
      undefined,
      "",
      " ",
      "some-ip",
      "203.0.113",
      "203.0.113.7.1",
      "01.2.3.4",
      "203.0.113.7:443",
      "2001:db8::g",
      "203.0.113.7%garbage",
      "203.0.113.7%",
      "2001:db8::1%",
      "2001:db8::1%eth0%junk",
      "2001:db8::1%%",
      "%eth0",
      ["203.0.113.7"],
    ])
      assert.equal(caller(none), undefined);
  });

  it("reads the last address by default, and never the caller's own text", () => {
    assert.equal(
      caller("198.51.100.1, 203.0.113.7"),
      named("ipv4:203.0.113.7"),
    );
    assert.equal(caller("203.0.113.7, spoofed"), undefined);
  });

  it("reads as many addresses from the end as were appended", () => {
    const behind = callerHmac({ secret, hops: "2" });
    assert.equal(
      behind("198.51.100.1, 203.0.113.7, 35.191.0.1"),
      named("ipv4:203.0.113.7"),
    );
    // Reached around the load balancer, with fewer addresses than hops.
    assert.equal(behind("203.0.113.7"), undefined);
    assert.equal(
      callerHmac({ secret, hops: 2 })("203.0.113.7, 35.191.0.1"),
      named("ipv4:203.0.113.7"),
    );
  });

  it("gives another name under another secret", () => {
    assert.notEqual(
      caller("203.0.113.7"),
      callerHmac({ secret: "some-other-secret" })("203.0.113.7"),
    );
  });

  it("refuses to start with hops that are not a positive whole number", () => {
    for (const hops of ["0", 0, "-1", "1.5", "two", "", " 1", "1 ", null, NaN])
      assert.throws(
        () => callerHmac({ secret, hops }),
        /positive whole number/,
      );
  });

  it("refuses to start without a secret", () => {
    for (const none of [undefined, "", 5, null])
      assert.throws(() => callerHmac({ secret: none }), /secret/);
    assert.throws(() => callerHmac(), /secret/);
  });
});
