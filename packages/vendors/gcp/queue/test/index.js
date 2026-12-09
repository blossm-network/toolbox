import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake, useFakeTimers } from "sinon";

import queue from "../index.js";
import deps from "../deps.js";

chai.use(sinonChai);
const { expect } = chai;

let clock;
const now = new Date();

const queueParent = "some-queue-parent";
const locationParent = "some-location-parent";
const taskResponse = "some-task-response";
const queueResponse = "some-queue-response";
const url = "https://some-url.co";
const data = { a: 1 };
const project = "some-project";
const location = "some-location";
const name = "some-name";
const serviceAccountEmail = "some-service-account-email";

const region = "some-region";
const computeUrlId = "some-compute-url-id";

process.env.GCP_PROJECT = project;
process.env.GCP_REGION = region;
process.env.GCP_COMPUTE_URL_ID = computeUrlId;

describe("Queue", () => {
  beforeEach(() => {
    clock = useFakeTimers(now.getTime());
  });
  afterEach(() => {
    clock.restore();
    restore();
  });

  it("should call create with the correct params", async () => {
    const queuePathFake = fake.returns(queueParent);
    const locationPathFake = fake.returns(locationParent);
    const createQueueFake = fake.returns([queueResponse]);
    replace(queue.__client, "locationPath", locationPathFake);
    replace(queue.__client, "queuePath", queuePathFake);
    replace(queue.__client, "createQueue", createQueueFake);
    const result = await queue.create({
      project,
      location,
      name,
    });
    expect(locationPathFake).to.have.been.calledWith(project, location);
    expect(queuePathFake).to.have.been.calledWith(project, location, name);
    expect(createQueueFake).to.have.been.calledWith({
      parent: locationParent,
      queue: {
        name: queueParent,
        retryConfig: {
          maxAttempts: 200,
          maxRetryDuration: { seconds: 0 },
          minBackoff: { seconds: 10 },
          maxBackoff: { seconds: 3600 },
          maxDoublings: 8,
        },
        stackdriverLoggingConfig: { samplingRatio: 1 },
      },
    });
    expect(result).to.equal(queueResponse);
  });
  it("should call enqueue with the correct params", async () => {
    const queuePathFake = fake.returns(queueParent);
    const createTaskFake = fake.returns([taskResponse]);
    replace(queue.__client, "queuePath", queuePathFake);
    replace(queue.__client, "createTask", createTaskFake);
    const result = await queue.enqueue({
      serviceAccountEmail,
      project,
      queue: name,
      computeUrlId: "custom-compute-url-id",
      location: "custom-region",
    })({
      url,
      data,
      method: "put",
    });
    expect(queuePathFake).to.have.been.calledWith(
      project,
      "custom-region",
      name,
    );
    expect(createTaskFake).to.have.been.calledWith({
      parent: queueParent,
      task: {
        httpRequest: {
          url,
          httpMethod: "PUT",
          oidcToken: {
            serviceAccountEmail,
            audience: url,
          },
          headers: {
            "content-type": "application/json",
          },
          body: Buffer.from(JSON.stringify(data)).toString("base64"),
        },
        scheduleTime: {
          seconds: Date.now() / 1000,
        },
      },
    });
    expect(result).to.equal(taskResponse);
  });
  it("should call enqueue with the correct params and clean URL correctly for audience", async () => {
    const queuePathFake = fake.returns(queueParent);
    const createTaskFake = fake.returns([taskResponse]);
    replace(queue.__client, "queuePath", queuePathFake);
    replace(queue.__client, "createTask", createTaskFake);
    const narrowUrl = url + "/asdf?a=1&b=2";
    const result = await queue.enqueue({
      serviceAccountEmail,
      project,
      queue: name,
      computeUrlId: "custom-compute-url-id",
      location: "custom-region",
    })({
      url: narrowUrl,
      data,
      method: "put",
    });
    expect(queuePathFake).to.have.been.calledWith(
      project,
      "custom-region",
      name,
    );
    expect(createTaskFake).to.have.been.calledWith({
      parent: queueParent,
      task: {
        httpRequest: {
          url: narrowUrl,
          httpMethod: "PUT",
          oidcToken: {
            serviceAccountEmail,
            audience: url,
          },
          headers: {
            "content-type": "application/json",
          },
          body: Buffer.from(JSON.stringify(data)).toString("base64"),
        },
        scheduleTime: {
          seconds: Date.now() / 1000,
        },
      },
    });
    expect(result).to.equal(taskResponse);
  });
  it("should call enqueue with the correct params with wait and optionals missing", async () => {
    const queuePathFake = fake.returns(queueParent);
    const createTaskFake = fake.returns([taskResponse]);
    replace(queue.__client, "queuePath", queuePathFake);
    replace(queue.__client, "createTask", createTaskFake);
    // With no account passed, the task is delivered as the service itself,
    // read from the platform once and kept.
    const identityFake = fake.resolves(
      "own@some-project.iam.gserviceaccount.com",
    );
    replace(deps, "identity", identityFake);
    const result = await queue.enqueue({
      project,
      queue: name,
      wait: 4,
      location,
    })({ url });
    await queue.enqueue({ project, queue: name, location })({ url });
    expect(identityFake).to.have.been.calledOnce;
    expect(queuePathFake).to.have.been.calledWith(project, location);
    expect(createTaskFake).to.have.been.calledWith({
      parent: queueParent,
      task: {
        httpRequest: {
          url,
          httpMethod: "POST",
          oidcToken: {
            serviceAccountEmail: "own@some-project.iam.gserviceaccount.com",
            audience: url,
          },
          headers: {
            "content-type": "application/json",
          },
          body: Buffer.from(JSON.stringify({})).toString("base64"),
        },
        scheduleTime: {
          seconds: 4 + Date.now() / 1000,
        },
      },
    });
    expect(result).to.equal(taskResponse);
  });
  it("should call enqueue with the correct params with token", async () => {
    const queuePathFake = fake.returns(queueParent);
    const createTaskFake = fake.returns([taskResponse]);
    replace(queue.__client, "queuePath", queuePathFake);
    replace(queue.__client, "createTask", createTaskFake);
    const token = "some-token";
    const result = await queue.enqueue({
      serviceAccountEmail,
      project,
      queue: name,
      location,
    })({
      url,
      data,
      token,
    });
    expect(queuePathFake).to.have.been.calledWith(project, location);
    expect(createTaskFake).to.have.been.calledWith({
      parent: queueParent,
      task: {
        httpRequest: {
          url,
          httpMethod: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer some-token",
          },
          body: Buffer.from(JSON.stringify(data)).toString("base64"),
        },
        scheduleTime: {
          seconds: Date.now() / 1000,
        },
      },
    });
    expect(result).to.equal(taskResponse);
  });
});

describe("Queue identity", () => {
  afterEach(() => restore());
  it("should not enqueue, nor remember the failure, when its identity can't be read", async () => {
    // A fresh module, so no identity is held from an earlier test.
    const { default: fresh } = await import(`../index.js?fresh=${Date.now()}`);
    const createTaskFake = fake.returns(["task"]);
    replace(fresh.__client, "queuePath", fake.returns("parent"));
    replace(fresh.__client, "createTask", createTaskFake);
    const identityFake = fake.rejects(new Error("unreachable"));
    replace(deps, "identity", identityFake);
    const enqueue = (extra) =>
      fresh.enqueue({ project: "p", queue: "q", location: "l" })({
        url: "https://example.invalid",
        ...extra,
      });
    for (let attempt = 0; attempt < 2; attempt++) {
      let error;
      try {
        await enqueue();
      } catch (e) {
        error = e;
      }
      expect(error.message).to.equal("unreachable");
    }
    expect(createTaskFake).to.not.have.been.called;
    expect(identityFake).to.have.been.calledTwice;
    // A caller's own token needs no identity at all.
    await enqueue({ token: "t" });
    expect(identityFake).to.have.been.calledTwice;
    expect(createTaskFake).to.have.been.calledOnce;
  });
});
