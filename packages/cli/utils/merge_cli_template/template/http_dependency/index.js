import express from "express";

const server = express();

const mocks = JSON.parse(process.env.MOCKS);

const counts = {};

for (const mock of mocks) {
  const key = `${mock.method}-${mock.path}`;
  counts[key] = 0;
  server[mock.method.toLowerCase()](`${mock.path || ""}/:id?`, (_, res) => {
    const count = counts[key]++;
    // A call's own answer first. A stated response is sent as it is, a false
    // or empty one too.
    const call = mock.calls?.[count];
    const body = call?.response ?? mock.response ?? {};
    const answer = res.status(call?.code ?? mock.code ?? 200);
    // Express reads a number given to `send` as a status code.
    if (typeof body == "number") answer.json(body);
    else answer.send(body);
  });
}

server.listen(process.env.PORT);

console.log(`Dependency server started on port: ${process.env.PORT}`);

export default server;
