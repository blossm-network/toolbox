import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake } from "sinon";
import secret from "../index.js";
import deps from "../deps.js";

chai.use(sinonChai);
const { expect } = chai;

const bucket = "some-bucket";
const key = "some-key";
const ring = "some-key-ring";
const location = "some-key-location";
const project = "some-project";
const encrypted = "some-encrpyted-secret";
const secretMessage = "some-secret";
const cipher = "cipher";

process.env.GCP_SECRET_BUCKET = bucket;
process.env.GCP_KMS_SECRET_BUCKET_KEY_RING = ring;
process.env.GCP_KMS_SECRET_BUCKET_KEY_LOCATION = location;
process.env.GCP_PROJECT = project;

describe("Secrets", () => {
  afterEach(() => {
    restore();
  });
  it("should return the correct secret for get", async () => {
    const downloadFake = fake.resolves(Buffer.from(` ${encrypted}\n`));
    const decryptFake = fake.returns(secretMessage);
    replace(deps, "downloadBuffer", downloadFake);
    replace(deps, "decrypt", decryptFake);

    const result = await secret.get(key);
    expect(downloadFake).to.have.been.calledWith({
      bucket,
      file: `${key}.txt.encrypted`,
    });
    expect(decryptFake).to.have.been.calledWith({
      message: encrypted,
      key,
      ring,
      location,
      project,
    });
    expect(result).to.equal(secretMessage);
  });
  it("should return the correct secret with passed in options in get", async () => {
    const downloadFake = fake.resolves(Buffer.from(encrypted));
    const decryptFake = fake.returns(secretMessage);
    replace(deps, "downloadBuffer", downloadFake);
    replace(deps, "decrypt", decryptFake);

    const result = await secret.get(key, {
      project: "some-other-project",
      ring: "some-other-ring",
      location: "some-other-location",
      bucket: "some-other-bucket",
    });
    expect(downloadFake).to.have.been.calledWith({
      bucket: "some-other-bucket",
      file: `${key}.txt.encrypted`,
    });
    expect(decryptFake).to.have.been.calledWith({
      message: encrypted,
      key,
      ring: "some-other-ring",
      location: "some-other-location",
      project: "some-other-project",
    });
    expect(result).to.equal(secretMessage);
  });
  it("should throw correctly with get", async () => {
    const error = new Error("some-error");
    const downloadFake = fake.rejects(error);
    replace(deps, "downloadBuffer", downloadFake);
    try {
      await secret.get(key);

      //shouldn't get called
      expect(1).to.equal(0);
    } catch (e) {
      expect(e).to.equal(error);
    }
  });
  it("should create the correct secret", async () => {
    const createKeyFake = fake();
    const uploadFake = fake();
    const encryptFake = fake.returns(cipher);
    replace(deps, "createKey", createKeyFake);
    replace(deps, "uploadBuffer", uploadFake);
    replace(deps, "encrypt", encryptFake);

    const result = await secret.create(key, secretMessage);
    expect(createKeyFake).to.have.been.calledWith({
      id: key,
      project,
      ring,
      location,
    });
    expect(encryptFake).to.have.been.calledWith({
      message: secretMessage,
      key,
      ring,
      location,
      project,
    });
    expect(uploadFake).to.have.been.calledWith({
      buffer: Buffer.from(cipher),
      destination: `${key}.txt.encrypted`,
      bucket,
    });
    expect(result).to.be.undefined;
  });
  it("should create the correct secret if creating a key throws", async () => {
    const createKeyFake = fake.rejects(
      Object.assign(new Error("already exists"), { code: 6 })
    );
    const uploadFake = fake();
    const encryptFake = fake.returns(cipher);
    replace(deps, "createKey", createKeyFake);
    replace(deps, "uploadBuffer", uploadFake);
    replace(deps, "encrypt", encryptFake);

    const result = await secret.create(key, secretMessage);
    expect(createKeyFake).to.have.been.calledWith({
      id: key,
      project,
      ring,
      location,
    });
    expect(encryptFake).to.have.been.calledWith({
      message: secretMessage,
      key,
      ring,
      location,
      project,
    });
    expect(uploadFake).to.have.been.calledWith({
      buffer: Buffer.from(cipher),
      destination: `${key}.txt.encrypted`,
      bucket,
    });
    expect(result).to.be.undefined;
  });
  it("should create the correct secret with passed in params", async () => {
    const createKeyFake = fake();
    const uploadFake = fake();
    const encryptFake = fake.returns(cipher);
    replace(deps, "createKey", createKeyFake);
    replace(deps, "uploadBuffer", uploadFake);
    replace(deps, "encrypt", encryptFake);

    const result = await secret.create(key, secretMessage, {
      project: "some-other-project",
      ring: "some-other-ring",
      location: "some-other-location",
      bucket: "some-other-bucket",
    });
    expect(createKeyFake).to.have.been.calledWith({
      id: key,
      project: "some-other-project",
      ring: "some-other-ring",
      location: "some-other-location",
    });
    expect(encryptFake).to.have.been.calledWith({
      message: secretMessage,
      key,
      ring: "some-other-ring",
      location: "some-other-location",
      project: "some-other-project",
    });
    expect(uploadFake).to.have.been.calledWith({
      buffer: Buffer.from(cipher),
      destination: `${key}.txt.encrypted`,
      bucket: "some-other-bucket",
    });
    expect(result).to.be.undefined;
  });
  it("should throw correctly with create", async () => {
    const error = new Error("some-error");
    const encryptFake = fake.rejects(error);
    const createKeyFake = fake();
    replace(deps, "createKey", createKeyFake);
    replace(deps, "encrypt", encryptFake);
    try {
      await secret.create(key, secretMessage);

      //shouldn't get called
      expect(1).to.equal(0);
    } catch (e) {
      expect(e).to.equal(error);
    }
  });
});
