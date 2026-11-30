import forwardedToken from "@blossm/forwarded-token";

export default ({ mainFn, viewsFn }) => {
  return async (req, res) => {
    const response = await mainFn({
      query: req.query.query,
      ...(req.query.context && { context: req.query.context }),
      viewsFn: viewsFn({
        ...(req.query.context && { context: req.query.context }),
        ...(req.query.claims && { claims: req.query.claims }),
        ...(forwardedToken(req) && { token: forwardedToken(req) }),
      }),
    });

    res.status(200).send(response);
  };
};
