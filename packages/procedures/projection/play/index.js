import deps from "./deps.js";

const data = (req) => {
  try {
    const dataString = Buffer.from(req.body.message.data, "base64")
      .toString()
      .trim();
    return JSON.parse(dataString);
  } catch (e) {
    throw deps.badRequestError.message("Invalid data format.");
  }
};

export default ({ mainFn, aggregateFn, readFactFn, mutedEvents = [] }) =>
  async (req, res) => {
    // A notice of an event is played at generation 0, whatever it says. A
    // play without a notice is a replay's, and says its replay's generation.
    const { root, action, domain, service, generation } = req.body.message
      ? { ...data(req), generation: 0 }
      : { ...req.body, action: undefined };

    if (!root) throw deps.badRequestError.message("A root wasn't specified.");
    if (
      !req.body.message &&
      !(Number.isSafeInteger(generation) && generation > 0)
    )
      throw deps.badRequestError.message(
        "A replayed root is played with its replay's generation.",
      );

    const push =
      action != undefined &&
      !mutedEvents.some(
        (e) =>
          e.service == service &&
          e.domain == domain &&
          e.actions.includes(action),
      );

    const aggregate = await aggregateFn({
      root,
      domain,
      service,
    });

    await mainFn({
      aggregate,
      aggregateFn,
      readFactFn,
      push,
      generation,
      ...(action && { action }),
    });

    res.sendStatus(204);
  };
