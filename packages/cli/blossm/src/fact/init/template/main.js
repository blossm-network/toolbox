/**
 * This file is required.
 *
 * Answers a read of the fact.
 *
 * The function is given the request's query, the root from the URL path when
 * there is one, the request's context and claims, and functions that read
 * aggregates and other facts. It returns { response }, which is sent as the
 * answer, and may return { headers } with it. A read of /stream/<root> is
 * given streamFn to write its answer with instead.
 *
 */

import deps from "./deps.js";

export default async ({ query, root, context, claims }) => {
  await deps
    .eventStore({
      domain: "some-domain",
      service: "some-service",
    })
    .set({ token: { internalFn: deps.gcpToken } })
    .aggregate("some-root");

  //eslint-disable-next-line no-console
  console.log("Do something with: ", { query, root, context, claims });
  return { response: { some: "response " } };
};
