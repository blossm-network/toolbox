import { createHmac } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";

// The eight groups of an IPv6 address, as numbers. `ip` has passed isIP, so
// its shape is not checked again here.
const groups = (ip) => {
  const [head, tail] = ip.split("::");
  const parse = (part) =>
    part
      ? part.split(":").flatMap((group) => {
          // An IPv4 address written into the last 32 bits.
          if (!group.includes(".")) return [parseInt(group, 16)];
          const [a, b, c, d] = group.split(".").map(Number);
          return [(a << 8) | b, (c << 8) | d];
        })
      : [];
  const before = parse(head);
  const after = parse(tail);
  return [
    ...before,
    ...Array(8 - before.length - after.length).fill(0),
    ...after,
  ];
};

// What is hashed for an address: an IPv4 address whole, and an IPv6 address
// down to its /64, which is what one caller is given. An IPv4 address carried
// in an IPv6 one (`::ffff:1.2.3.4`) is that IPv4 address. The kind is part of
// the text, so no IPv4 address hashes as an IPv6 one does.
const canonical = (address) => {
  if (isIPv4(address)) return `ipv4:${address}`;
  // An IPv6 address may end in one zone, which names an interface of this
  // machine and not the caller. node takes any text after the first `%`, an
  // empty one or one with a second `%` in it too, so the zone is checked
  // here.
  const [ip, zone, ...rest] = address.split("%");
  if (!isIPv6(ip) || zone === "" || rest.length) return undefined;
  const all = groups(ip);
  if (all.slice(0, 5).every((group) => group == 0) && all[5] == 0xffff)
    return `ipv4:${all[6] >> 8}.${all[6] & 255}.${all[7] >> 8}.${all[7] & 255}`;
  return `ipv6/64:${all
    .slice(0, 4)
    .map((group) => group.toString(16).padStart(4, "0"))
    .join(":")}`;
};

// The secret every command gateway of one network and environment reads, as
// it is named in the secrets bucket.
export const secretName = "caller-hmac-key";

// Makes the function that names a request's caller: 64 lowercase hex
// characters, an HMAC-SHA-256 of the caller's address under `secret`, or
// nothing when the request shows no address.
//
// The address is read from X-Forwarded-For. Google appends to that header the
// address that connected to it, and then the load balancer's own when there
// is one; `hops` says how many it appended. Everything before that was
// written by the caller, so it is never read.
//
// A count above one is only right for a service that can't be reached around
// its load balancer. Anywhere else it would land on the caller's own text.
export default ({ secret, hops = 1 } = {}) => {
  if (typeof secret != "string" || !secret)
    throw new Error("A caller is named with a secret, and none was given.");
  if (!/^[1-9]\d*$/.test(String(hops)))
    throw new Error(
      "The number of addresses appended to X-Forwarded-For must be a positive whole number.",
    );
  const back = Number(hops);
  return (forwardedFor) => {
    const address = (typeof forwardedFor == "string" ? forwardedFor : "")
      .split(",")
      .at(-back)
      ?.trim();
    const text = address && canonical(address);
    if (!text) return undefined;
    return createHmac("sha256", secret)
      .update(`blossm.caller\n${text}`)
      .digest("hex");
  };
};
