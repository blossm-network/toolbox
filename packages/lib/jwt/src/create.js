import deps from "../deps.js";
import base64url from "base64url";
import defaultAlgorithm from "./algorithm.js";

// `expiresAt` is written as it is given, with no clock read, so the token
// ends exactly when the caller says. It is a date string as `validate` reads
// one.
const expiry = ({ expiresAt, expiresIn }) => {
  if (expiresAt === undefined)
    return deps.stringFromDate(new Date(deps.fineTimestamp() + expiresIn));
  if (expiresIn !== undefined)
    throw new Error("State expiresAt or expiresIn, not both.");
  if (typeof expiresAt != "string" || !Number.isFinite(Date.parse(expiresAt)))
    throw new Error("expiresAt must be a date string.");
  return expiresAt;
};

export default async ({
  options: { issuer, subject, audience, expiresAt, expiresIn, activeIn = 0 },
  payload = {},
  signFn,
  // The version of the key that signs, which the verifier then looks up.
  keyId,
  algorithm = defaultAlgorithm,
}) => {
  const header = {
    alg: algorithm,
    typ: "JWT",
    kid: keyId,
  };

  const stringifiedHeader = JSON.stringify(header);
  const encodedHeader = base64url.fromBase64(
    Buffer.from(stringifiedHeader).toString("base64"),
  );

  const stringifiedPayload = JSON.stringify({
    ...payload,
    iss: issuer,
    aud: audience instanceof Array ? audience.join(",") : audience,
    sub: subject,
    exp: expiry({ expiresAt, expiresIn }),
    nbf: deps.stringFromDate(new Date(deps.fineTimestamp() + activeIn)),
    iat: deps.dateString(),
    jti: deps.uuid(),
  });

  const encodedPayload = base64url.fromBase64(
    Buffer.from(stringifiedPayload).toString("base64"),
  );
  const token = `${encodedHeader}.${encodedPayload}`;

  const signature = await signFn(token);
  const encodedSignature = base64url.fromBase64(signature);

  return `${token}.${encodedSignature}`;
};
