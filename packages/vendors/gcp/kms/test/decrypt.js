import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake } from "sinon";

chai.use(sinonChai);
const { expect } = chai;

import kms from "../index.js";

const project = "some-gcp-project";
const ring = "some-key-ring";
const key = "some-key";
const location = "some-key-location";

const message = "This is my message to sign";

// const actualProject = "blossm";
// const actualLocation = "global";
// const actualRing = "test-ring";
// const actualKey = "test-sym-key";

describe("Kms decrypt", () => {
  afterEach(() => {
    restore();
  });
  it("should decrypt correctly", async () => {
    const path = "some-path";
    const pathFake = fake.returns(path);
    const decrpytedMessage = "some-decrypted-message";
    const decryptFake = fake.returns([
      { plaintext: Buffer.from(decrpytedMessage) },
    ]);
    replace(kms.__client, "cryptoKeyPath", pathFake);
    replace(kms.__client, "decrypt", decryptFake);
    const result = await kms.decrypt({ message, key, ring, location, project });
    expect(pathFake).to.have.been.calledWith(project, location, ring, key);
    expect(result).to.equal(decrpytedMessage);
    expect(decryptFake).to.have.been.calledWith({
      name: path,
      ciphertext: Buffer.from(message, "base64"),
    });
  });
  it("should preserve leading and trailing whitespace losslessly", async () => {
    const path = "some-path";
    const pathFake = fake.returns(path);
    const decryptedMessage = " some-decrypted-message\n";
    const decryptFake = fake.returns([
      { plaintext: Buffer.from(decryptedMessage) },
    ]);
    replace(kms.__client, "decrypt", decryptFake);
    replace(kms.__client, "cryptoKeyPath", pathFake);
    const result = await kms.decrypt({ message, key, ring, location, project });
    expect(pathFake).to.have.been.calledWith(project, location, ring, key);
    expect(result).to.equal(decryptedMessage);
    expect(decryptFake).to.have.been.calledWith({
      name: path,
      ciphertext: Buffer.from(message, "base64"),
    });
  });
  it("should throw correctly", async () => {
    const path = "some-path";
    const pathFake = fake.returns(path);
    const error = new Error("some-error");
    const decryptFake = fake.rejects(error);
    replace(kms.__client, "cryptoKeyPath", pathFake);
    replace(kms.__client, "decrypt", decryptFake);
    try {
      await kms.decrypt({ message });

      //shouldn't get called
      expect(1).to.equal(0);
    } catch (e) {
      expect(e).to.equal(error);
    }
  });
  // it("should encrypt and decrypt correctly", async () => {
  //   const message = "I am a message";

  //   const ciphertext = await encrypt({
  //     message,
  //     key: actualKey,
  //     ring: actualRing,
  //     location: actualLocation,
  //     project: actualProject,
  //   });

  //   const plaintext = await decrypt({
  //     key: actualKey,
  //     ring: actualRing,
  //     location: actualLocation,
  //     project: actualProject,
  //     message: ciphertext,
  //   });

  //   expect(plaintext).to.equal(message);
  // });
});
