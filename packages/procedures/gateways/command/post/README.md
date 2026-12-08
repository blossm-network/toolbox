A command gateway server POST handler.

It passes on `req.callerHmac`, the name the gateway's server gave the caller,
as the command's `tx.callerHmac`. It reads no address.
