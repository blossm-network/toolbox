The header that carries a caller's token from one service to the next, and how to read it from a request.

```js
import forwardedToken, { header } from "@blossm/forwarded-token";

// Sending
request.get(url, { headers: { [header]: token } });

// Receiving
const token = forwardedToken(req);
```

The token travels in a header because query strings are written to request logs.
