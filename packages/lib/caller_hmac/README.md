Names a request's caller by a keyed hash of its address. The address itself
is kept nowhere: not in a transaction record, an event, a count's root or a
log.

```javascript
import callerHmac from "@blossm/caller-hmac";

// Once, when the server starts. Throws without a secret, and when `hops` is
// not a positive whole number.
const caller = callerHmac({
  secret, // A long random text only command gateways can read.
  hops: process.env.CLIENT_ADDRESS_HOPS, // 1 when left out.
});

// For each request. 64 lowercase hex characters, or undefined when the
// header shows no address.
const hmac = caller(req.headers["x-forwarded-for"]);
```

- The address is the one `hops` places from the end of `X-Forwarded-For`.
  Google appends the address that connected to it, and then the load
  balancer's own when there is one. Everything before that was written by
  the caller and is never read. A value above one is only right for a
  service that can't be reached around its load balancer.
- An IPv4 address is hashed whole. An IPv6 address is hashed down to its /64,
  so every spelling of one address, and every address of one /64, gives the
  same name. An IPv4 address carried in an IPv6 one (`::ffff:1.2.3.4`) is
  named as that IPv4 address.
- Anything that is not one address gives `undefined`.
- The same address under another secret gives another name. Replacing the
  secret therefore changes every caller's name at once.
