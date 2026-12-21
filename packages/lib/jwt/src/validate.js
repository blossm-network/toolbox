import base64url from "base64url";
import decode from "./decode.js";
import defaultAlgorithm from "./algorithm.js";

import deps from "../deps.js";

const timeClaim = (value) => {
  const timestamp = typeof value == "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp))
    throw deps.invalidCredentialsError.message(
      "The token time claim is invalid.",
    );
  return timestamp;
};

export default async ({
  token,
  verifyFn,
  audience,
  algorithm = defaultAlgorithm,
}) => {
  const invalidFormat = () =>
    deps.invalidCredentialsError.message("The token format is invalid.");
  const parts = typeof token == "string" ? token.split(".") : [];
  if (
    parts.length != 3 ||
    parts.some(
      (part) =>
        !part || Buffer.from(part, "base64url").toString("base64url") != part,
    )
  )
    throw invalidFormat();
  const [header, payload, signature] = parts;

  // The header says which key version signed. It is read before it is
  // trusted, and only to choose the key the signature must then satisfy.
  let headers, claims;
  try {
    ({ headers, claims } = decode(token));
  } catch {
    throw invalidFormat();
  }

  // What a token holds is the token's own: claims that are not an object,
  // like the missing or mistyped claims below, are refused as a bad token.
  if (!claims || typeof claims != "object" || Array.isArray(claims))
    throw invalidFormat();

  if (headers?.alg != algorithm)
    throw deps.invalidCredentialsError.message("The token algorithm is wrong.");

  if (typeof headers.kid != "string") throw invalidFormat();

  if (
    typeof claims.aud != "string" ||
    !claims.aud.split(",").includes(audience)
  )
    throw deps.invalidCredentialsError.message(
      "The token is intended for a different audience.",
    );

  // Throw if the token is expired or not active yet before calling verifyFn.
  const now = Date.now();

  if (timeClaim(claims.exp) <= now)
    throw deps.invalidCredentialsError.message("The token is expired.", {
      info: { reason: "expired" },
    });

  if (claims.nbf !== undefined && timeClaim(claims.nbf) > now)
    throw deps.invalidCredentialsError.message("The token isn't active yet.");

  const isVerified = await verifyFn({
    message: `${header}.${payload}`,
    signature: base64url.toBase64(signature),
    keyId: headers.kid,
    algorithm,
  });

  if (!isVerified)
    throw deps.invalidCredentialsError.message("The signature is wrong.");

  return claims;
};
