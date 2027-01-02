import { registerHooks } from "node:module";

// Loaded with `--import` into every process of a hermetic network test: each
// procedure started for it, and the suite run against them. It is the one
// place a cloud package is swapped for its double and a call is sent to
// loopback, so the packages themselves hold no test code.
//
// The swap is made when a package is resolved, so the real one is never
// evaluated: @blossm/gcp-storage and @blossm/gcp-pubsub make a client, which
// starts looking for credentials, as they load.
const doubles = Object.fromEntries(
  ["kms", "secret", "storage", "pubsub", "token"].map((name) => [
    `@blossm/gcp-${name}`,
    new URL(`./gcp_${name}.js`, import.meta.url).href,
  ]),
);

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    doubles[specifier]
      ? { url: doubles[specifier], format: "module", shortCircuit: true }
      : nextResolve(specifier, context),
});

// Where each host of the run listens on loopback: the procedures by the name
// the others call them, and the stand-ins by the host they answer for.
const routes = JSON.parse(process.env.BLOSSM_TEST_ROUTES || "{}");
const send = globalThis.fetch;

globalThis.fetch = (input, options) => {
  const url = new URL(input?.url ?? input);
  if (url.hostname == "127.0.0.1" || url.hostname == "localhost")
    return send(input, options);
  // Nothing here has an identity to be given a token for.
  if (url.hostname == "metadata.google.internal")
    return Promise.resolve(new Response(null, { status: 404 }));
  const to = routes[url.host] ?? routes[url.hostname];
  // Thrown as the call is made, not after a name lookup times out: a host no
  // procedure or stand-in of the run answers for is a mistake in the test.
  if (!to) {
    const message = `Unmapped host ${url.host}: a hermetic network test reaches only the procedures and stand-ins it starts. State a stand-in for it in testing.dependencies.`;
    // Said here too: a server answers its caller with less than it was told.
    console.error(message);
    throw new Error(message);
  }
  return send(`http://${to}${url.pathname}${url.search}`, options);
};
