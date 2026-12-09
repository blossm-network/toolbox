// A replay asks this of a view store before it reads any root, and every
// play it queues carries the answer. `generationFn` gives a whole number
// above zero, higher each time it is asked, whoever asks and however many
// ask at once.
//NOT MEANT TO BE PUBLIC: A GENERATION OUTDOES EVERY EARLIER WRITE OF THE SAME EVENTS.
export default ({ generationFn }) =>
  async (_, res) => {
    res.status(200).send({ generation: await generationFn() });
  };
