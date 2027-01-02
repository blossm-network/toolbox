import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";

// One loopback server that stands in for the cloud services a hermetic
// network test has no credentials for. Every procedure started for the run,
// and the suite run against it, asks this one server, so a token one of them
// signs verifies in another and what one encrypts another decrypts. The keys
// live only in this process and are gone when it closes.
//
// `roles` are the workspace's roles.yaml files, served as the roles bucket's
// contents. `secrets` are values by secret name; a secret not named there
// has a value made from its name, the same on every run.
export const secretValue = (name) =>
  crypto
    .createHash("sha256")
    .update(`blossm-test-secret:${name}`)
    .digest("hex");

export default async ({ roles = [], secrets = {} } = {}) => {
  const keyring = new Map();
  const keyOf = ({ ring, key }) => {
    const id = `${ring}/${key}`;
    if (!keyring.has(id))
      keyring.set(id, {
        ...crypto.generateKeyPairSync("ml-dsa-65"),
        secret: crypto.randomBytes(32),
      });
    return keyring.get(id);
  };
  const stored = { ...secrets };

  const routes = {
    "/kms/encrypt": (body) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv(
        "aes-256-gcm",
        keyOf(body).secret,
        iv,
      );
      return {
        ciphertext: Buffer.concat([
          iv,
          cipher.update(Buffer.from(body.message, "base64")),
          cipher.final(),
          cipher.getAuthTag(),
        ]).toString("base64"),
      };
    },
    "/kms/decrypt": (body) => {
      const sealed = Buffer.from(body.ciphertext, "base64");
      const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        keyOf(body).secret,
        sealed.subarray(0, 12),
      );
      decipher.setAuthTag(sealed.subarray(-16));
      return {
        plaintext: Buffer.concat([
          decipher.update(sealed.subarray(12, -16)),
          decipher.final(),
        ]).toString("base64"),
      };
    },
    "/kms/sign": (body) => ({
      signature: crypto
        .sign(null, Buffer.from(body.message, "base64"), keyOf(body).privateKey)
        .toString("base64"),
    }),
    "/kms/public-key": (body) => ({
      jwk: keyOf(body).publicKey.export({ format: "jwk" }),
    }),
    "/secret/get": ({ name }) => ({ value: stored[name] ?? secretValue(name) }),
    "/secret/create": ({ name, value }) => {
      stored[name] = value;
      return {};
    },
    "/storage/contents": () => ({
      files: roles.map((file) => fs.readFileSync(file).toString("base64")),
    }),
  };

  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      let status = 200;
      let answer;
      try {
        const route = routes[request.url];
        if (route) answer = route(JSON.parse(Buffer.concat(chunks)));
        else status = 404;
      } catch (error) {
        status = 500;
        answer = { message: error.message };
      }
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer ?? {}));
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
};
