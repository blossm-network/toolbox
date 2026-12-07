import deps from "./deps.js";

// One event exactly as it was stored, by its hash or by its root and number.
// Unlike an aggregate, it never reflects anything written later.
export default ({ findEventsFn }) =>
  async (req, res) => {
    const { hash } = req.params;
    const { root } = req.query;
    const number = Number(req.query.number);

    if (
      !hash &&
      (!root ||
        req.query.number == undefined ||
        !Number.isSafeInteger(number) ||
        number < 0)
    )
      throw deps.badRequestError.message(
        "An event is read by its hash, or by its root and number.",
      );

    const [event] = await findEventsFn({
      query: hash
        ? { hash }
        : { "headers.root": root, "headers.number": number },
    });

    if (!event)
      throw deps.resourceNotFoundError.message("This event wasn't found.");

    res.send(event);
  };
