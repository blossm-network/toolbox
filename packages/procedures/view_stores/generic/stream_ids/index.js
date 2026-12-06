import deps from "./deps.js";

const defaultFn = (query) => query;

//NOT MEANT TO BE PUBLIC SINCE THERES NO REQUIRED CONTEXT CHECK.
export default ({ streamFn, queryFn = defaultFn }) => {
  return async (req, res) => {
    const queryBody = deps.viewQuery.query(queryFn(req.query.query || {}));
    const sort = deps.viewQuery.sort(req.query.sort);
    const parallel = deps.viewQuery.parallel(req.query.parallel);
    const formattedQueryBody = deps.viewQuery.under("body", queryBody);

    await streamFn({
      query: {
        ...formattedQueryBody,
        ...(req.query.context && {
          "headers.context": {
            root: req.query.context[process.env.CONTEXT].root,
            domain: process.env.CONTEXT,
            service: req.query.context[process.env.CONTEXT].service,
            network: req.query.context[process.env.CONTEXT].network,
          },
        }),
      },
      ...(sort && { sort: deps.viewQuery.under("body", sort) }),
      ...(parallel && { parallel }),
      fn: (view) =>
        res.write(
          JSON.stringify({
            id: view.headers.id,
          }),
        ),
    });

    res.end();
  };
};
