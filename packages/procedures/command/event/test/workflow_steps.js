import assert from "node:assert/strict";
import eventRoute, { run, waitRootFor } from "../index.js";

describe("Durable workflow step.memoize and race-free step.waitFor", () => {
  let savedEnv;
  beforeEach(() => {
    savedEnv = { ...process.env };
    process.env.DOMAIN = "workflow";
    process.env.SERVICE = "ai";
    process.env.NAME = "agent";
    process.env.NETWORK = "example.test";
    process.env.PROCEDURE = "command";
  });
  afterEach(() => {
    for (const k of Object.keys(process.env))
      if (!(k in savedEnv)) delete process.env[k];
    Object.assign(process.env, savedEnv);
  });

  it("memoizes side-effecting step once and replays stored artifact on retry", async () => {
    const stepStore = new Map();
    let llmCalls = 0;
    const rules = [
      { id: "start.workflow.ai", action: "start", domain: "workflow", service: "ai" },
    ];
    const sourceEvent = {
      hash: "evt-1",
      headers: {
        root: "run-1",
        action: "start",
        domain: "workflow",
        service: "ai",
        network: "example.test",
      },
      payload: { prompt: "hi" },
      context: {},
      tx: { id: "tx-1", path: [] },
    };

    const readStepFn = async ({ step }) => stepStore.get(step) || [];
    const commitStepFn = async ({ step, eventData }) => {
      if (!stepStore.has(step)) {
        stepStore.set(
          step,
          eventData.map(({ event }, idx) => ({
            ...event,
            hash: `h-${step}-${idx}`,
          })),
        );
      }
      return { events: stepStore.get(step) };
    };

    let shouldFailAfterMemoize = true;
    const runner = run({
      rules,
      readStepFn,
      commitStepFn,
      aggregateFn: () => () => {},
      queryAggregatesFn: () => () => {},
      readFactFn: () => () => {},
      streamFactFn: () => () => {},
      countFn: () => () => {},
      commandFn: () => () => {},
      mainFn: async ({ step }) => {
        const answer = await step.memoize("llm-call", async () => {
          llmCalls++;
          return { text: "hello human" };
        });
        if (shouldFailAfterMemoize) {
          shouldFailAfterMemoize = false;
          throw new Error("transient failure after memoize");
        }
        return {
          events: [{ root: "run-1", action: "finish", payload: answer }],
        };
      },
    });

    await assert.rejects(() =>
      runner({ rule: "start.workflow.ai", event: sourceEvent }),
    );
    assert.equal(llmCalls, 1);

    const completion = await runner({
      rule: "start.workflow.ai",
      event: sourceEvent,
    });
    assert.equal(llmCalls, 1);
    assert.deepEqual(completion.payload, { text: "hello human" });
  });

  it("suspends on step.waitFor and resumes cleanly when a signal:true event arrives", async () => {
    const stepStore = new Map();
    const eventsByKey = new Map();
    const rules = [
      { id: "start.workflow.ai", action: "start", domain: "workflow", service: "ai" },
      {
        id: "approve.workflow.ai",
        action: "approve",
        domain: "workflow",
        service: "ai",
        signal: true,
      },
    ];
    const sourceEvent = {
      hash: "evt-start",
      headers: {
        root: "run-2",
        action: "start",
        domain: "workflow",
        service: "ai",
        network: "example.test",
      },
      payload: {},
      context: {},
      tx: { id: "tx-2", path: [] },
    };
    const approvalEvent = {
      hash: "evt-approve",
      headers: {
        root: "run-2",
        action: "approve",
        domain: "workflow",
        service: "ai",
        network: "example.test",
      },
      payload: { approvedBy: "alice" },
      context: {},
      tx: { id: "tx-3", path: [] },
    };

    const readStepFn = async ({ step }) => stepStore.get(step) || [];
    const commitStepFn = async ({ step, eventData }) => {
      if (!stepStore.has(step)) {
        const committed = eventData.map(({ event }, idx) => ({
          ...event,
          hash: `h-${step}-${idx}`,
        }));
        stepStore.set(step, committed);
        for (const ev of committed) {
          const k = `${ev.headers.root}:${ev.headers.action}`;
          eventsByKey.set(k, [...(eventsByKey.get(k) || []), ev]);
        }
      }
      return { events: stepStore.get(step) };
    };
    const findEventsFn = async ({ root, action }) =>
      eventsByKey.get(`${root}:${action}`) || [];

    const runner = run({
      rules,
      readStepFn,
      commitStepFn,
      findEventsFn,
      aggregateFn: () => () => {},
      queryAggregatesFn: () => () => {},
      readFactFn: () => () => {},
      streamFactFn: () => () => {},
      countFn: () => () => {},
      commandFn: () => () => {},
      mainFn: async ({ step }) => {
        const sig = await step.waitFor({
          action: "approve",
          domain: "workflow",
          service: "ai",
          root: "run-2",
        });
        return {
          events: [
            {
              root: "run-2",
              action: "completed",
              payload: { approvedBy: sig.payload.approvedBy },
            },
          ],
        };
      },
    });

    // First delivery suspends cleanly and registers waiter on _wait:<hash>
    const first = await runner({
      rule: "start.workflow.ai",
      event: sourceEvent,
    });
    assert.deepEqual(first, { suspended: true });
    const waitRoot = waitRootFor({
      domain: "workflow",
      service: "ai",
      action: "approve",
      root: "run-2",
    });
    assert.equal((eventsByKey.get(`${waitRoot}:step-wait`) || []).length, 1);

    // Approval arrives and is persisted; Pub/Sub pushes signal:true notice
    eventsByKey.set("run-2:approve", [approvalEvent]);
    let status;
    const handler = eventRoute({
      rules,
      findEventsFn,
      eventFn: async ({ hash }) =>
        hash === "evt-approve" ? approvalEvent : sourceEvent,
      runFn: runner,
    });
    await handler(
      {
        params: { rule: "approve.workflow.ai" },
        body: {
          message: {
            data: Buffer.from(
              JSON.stringify({
                hash: "evt-approve",
                root: "run-2",
                action: "approve",
                domain: "workflow",
                service: "ai",
                network: "example.test",
              }),
            ).toString("base64"),
          },
        },
      },
      { sendStatus: (c) => (status = c) },
    );
    assert.equal(status, 204);
    assert.deepEqual(stepStore.get("complete")[0].payload, {
      approvedBy: "alice",
    });
  });
});
