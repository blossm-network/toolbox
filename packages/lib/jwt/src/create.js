import deps from "../deps.js";
import base64url from "base64url";
import defaultAlgorithm from "./algorithm.js";

// `expiresAt` is an RFC 7519 integer NumericDate (Unix epoch seconds), written
// unchanged with no clock read. `expiresIn` is milliseconds from now.
const expiry = ({ expiresAt, expiresIn, now }) => {
  if (expiresAt === undefined) return Math.floor((now + expiresIn) / 1000);
  if (expiresIn !== undefined)
    throw new Error("State expiresAt or expiresIn, not both.");
  if (typeof expiresAt != "number" || !Number.isSafeInteger(expiresAt))
    throw new Error("expiresAt must be an integer NumericDate in seconds.");
  return expiresAt;
};

const normalizeAudience = (audience) => {
  if (audience === undefined) return undefined;
  if (typeof audience == "string") return audience;
  if (
    Array.isArray(audience) &&
    audience.length > 0 &&
    audience.every((entry) => typeof entry == "string" && entry.length > 0)
  )
    return audience.length == 1 ? audience[0] : audience;
  throw new Error(
    "audience must be a string or non-empty array of non-empty strings.",
  );
};

export default async ({
  options: {
    issuer,
    subject,
    audience,
    expiresAt,
    expiresIn,
    activeIn = 0,
    typ = "JWT",
  },
  payload = {},
  signFn,
  // The namespaced key version that signs ("access-2"), looked up on verify.
  keyId,
  algorithm = defaultAlgorithm,
}) => {
  const header = {
    alg: algorithm,
    typ,
    ...(keyId !== undefined && { kid: keyId }),
  };

  const stringifiedHeader = JSON.stringify(header);
  const encodedHeader = base64url.fromBase64(
    Buffer.from(stringifiedHeader).toString("base64"),
  );

  const now = deps.fineTimestamp();
  const stringifiedPayload = JSON.stringify({
    ...payload,
    iss: issuer,
    aud: normalizeAudience(audience),
    sub: subject,
    exp: expiry({ expiresAt, expiresIn, now }),
    nbf: Math.floor((now + activeIn) / 1000),
    iat: Math.floor(now / 1000),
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
