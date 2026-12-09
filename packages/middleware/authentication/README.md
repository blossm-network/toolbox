Authentication middleware for the network.

A route with `protection: context` takes a caller or none. It goes on with no caller only when the credentials are refused, which is every 401: no token, a malformed, forged or expired one, one for another audience, one signed by a key version that is not there, or a Basic key or secret that is not right. A failure to check them, such as a public key request that answers 503 or cannot be made, is passed to the error handler and answered as a 5xx. A procedure behind such a route is never told "no caller" because of an outage.
