/**
 * This file is required.
 *
 * Answers a read of the composite.
 *
 * The function is given the request's query and context, and viewsFn, which
 * reads the view stores it is made of. What it returns is sent as the answer.
 *
 */

// import deps from "./deps.js";

export default async ({ query, viewsFn }) => {
  await viewsFn({
    name: "some-view-store-name",
    context: "some-view-store-context",
    query: {
      some: "query",
    },
    sort: {
      some: 1,
    },
  });
  //eslint-disable-next-line no-console
  console.log("Do something with: ", { query });
  return { some: "response" };
};
