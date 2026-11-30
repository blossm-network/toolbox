A channel's name, built from the view's name, the network that owns the view, and an optional context, key and principal.

```js
channelName({ name, network, context, key, principal });
// sessions.blossm_network.c.<root>.session.core.blossm_network.k.<key>
```

No two different sets of parts give the same name. A part that can't be written into a name (a dot, a slash, an empty value, a list) throws a `TypeError`.

## Known limits

- A network is written as it came. A subscriber and a publisher only meet if both know the view's network by the same spelling. A view served from one network and subscribed to from another has not been tried.
