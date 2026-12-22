import base64url from "base64url";
import decode from "./decode.js";
import defaultAlgorithm from "./algorithm.js";

import deps from "../deps.js";

const MAX_ACT_DEPTH = 4;

const timeClaim = (value) => {
  if (typeof value != "number" || !Number.isSafeInteger(value))
    throw deps.invalidCredentialsError.message(
      "The token time claim is invalid.",
    );
  return value;
};

const matchesAudience = (claim, audience) => {
  if (typeof audience != "string" || !audience) return false;
  if (typeof claim == "string") return claim === audience;
  if (
    Array.isArray(claim) &&
    claim.length > 0 &&
    claim.every((entry) => typeof entry == "string" && entry.length > 0)
  )
    return claim.includes(audience);
  return false;
};

const matchesIssuer = (claim, issuer) => {
  if (typeof claim != "string" || !claim) return false;
  if (Array.isArray(issuer)) return issuer.includes(claim);
  return claim === issuer;
};

const isNonEmptyString = (value) => typeof value == "string" && value.length > 0;

const isStringArray = (value) =>
  Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString);

const isValidAct = (value, depth = 1) => {
  if (
    depth > MAX_ACT_DEPTH ||
    !value ||
    typeof value != "object" ||
    Array.isArray(value)
  )
    return false;
  if (!isNonEmptyString(value.sub) || value.sub.length > 256) return false;
  if (value.iss !== undefined && !isNonEmptyString(value.iss)) return false;
  if (value.act !== undefined && !isValidAct(value.act, depth + 1)) return false;
  return true;
};

const validateDelegationClaims = (claims) => {
  const invalid = () =>
    deps.invalidCredentialsError.message(
      "The token delegation claim is invalid.",
    );
  if (claims.act !== undefined && !isValidAct(claims.act)) throw invalid();
  if (claims.scopes !== undefined && !isStringArray(claims.scopes))
    throw invalid();
  if (claims.allowedRoots !== undefined && !isStringArray(claims.allowedRoots))
    throw invalid();
  if (
    claims.maxCost !== undefined &&
    (typeof claims.maxCost != "number" ||
      !Number.isFinite(claims.maxCost) ||
      claims.maxCost < 0)
  )
    throw invalid();
};

export default async ({
  token,
  verifyFn,
  audience,
  issuer,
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

  if (typeof headers.kid != "string" || !headers.kid) throw invalidFormat();

  if (!matchesAudience(claims.aud, audience))
    throw deps.invalidCredentialsError.message(
      "The token is intended for a different audience.",
    );

  if (issuer !== undefined && !matchesIssuer(claims.iss, issuer))
    throw deps.invalidCredentialsError.message("The token issuer is invalid.");

  // Throw if the token is expired or not active yet before calling verifyFn.
  const nowSec = Math.floor(Date.now() / 1000);

  if (timeClaim(claims.exp) <= nowSec)
    throw deps.invalidCredentialsError.message("The token is expired.", {
      info: { reason: "expired" },
    });

  if (claims.nbf !== undefined && timeClaim(claims.nbf) > nowSec)
    throw deps.invalidCredentialsError.message("The token isn't active yet.");

  if (claims.iat !== undefined) timeClaim(claims.iat);

  validateDelegationClaims(claims);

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
