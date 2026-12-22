import deps from "./deps.js";

// One event exactly as it was stored, by its hash or by its root and number,
// or all events matching a root and action (used by durable workflow steps).
export default ({ findEventsFn }) =>
  async (req, res) => {
    const { hash } = req.params;
    const { root, action } = req.query;

    if (!hash && root && typeof action == "string" && action.length) {
      const events = await findEventsFn({
        query: { "headers.root": root, "headers.action": action },
        sort: { "headers.number": 1 },
      });
      res.send({ events });
      return;
    }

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
