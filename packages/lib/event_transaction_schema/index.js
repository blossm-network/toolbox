// Normalize transaction path dates to the JSON representation committed by tHash.
const timestamp = {
  type: String,
  set: (value) => (value == null ? value : new Date(value).toISOString()),
};

// RFC 7519 integer NumericDate (Unix epoch seconds). Using `Object` avoids
// Mongoose silently coercing strings into numbers.
const numericDate = {
  type: Object,
  validate: (value) => typeof value == "number" && Number.isSafeInteger(value),
};

const isNonEmptyString = (value) =>
  typeof value == "string" && value.length > 0;

const isStringArray = (value) =>
  Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString);

const isValidAct = (value, depth = 1) => {
  if (depth > 4 || !value || typeof value != "object" || Array.isArray(value))
    return false;
  if (!isNonEmptyString(value.sub) || value.sub.length > 256) return false;
  if (value.iss !== undefined && !isNonEmptyString(value.iss)) return false;
  if (value.act !== undefined && !isValidAct(value.act, depth + 1))
    return false;
  return true;
};

const isCallerHmac = (value) => /^[0-9a-f]{64}$/.test(value);

const isAud = (value) =>
  typeof value == "string" ||
  (Array.isArray(value) &&
    value.every((audience) => typeof audience == "string"));

const isMaxCost = (value) =>
  typeof value == "number" && Number.isFinite(value) && value >= 0;

// What Mongoose casts to a String path without failing.
const isText = (value) =>
  ["string", "number", "boolean"].includes(typeof value);

const isPrincipal = (value) =>
  value !== null &&
  typeof value == "object" &&
  !Array.isArray(value) &&
  ["root", "service", "network"].every(
    (key) => value[key] == undefined || isText(value[key]),
  );

// The claims the schema below checks with more than a cast, each with what
// it must be. The schema and `validateClaims` both read these.
const claimRules = {
  aud: [isAud, "a string or a list of strings"],
  exp: [numericDate.validate, "an integer NumericDate (Unix epoch seconds)"],
  iat: [numericDate.validate, "an integer NumericDate (Unix epoch seconds)"],
  nbf: [numericDate.validate, "an integer NumericDate (Unix epoch seconds)"],
  principal: [isPrincipal, "a map of root, service and network"],
  act: [
    (value) => isValidAct(value),
    "a map with a `sub` of 1 to 256 characters, nested at most 4 deep",
  ],
  scopes: [isStringArray, "a non-empty list of non-empty strings"],
  allowedRoots: [isStringArray, "a non-empty list of non-empty strings"],
  maxCost: [isMaxCost, "a finite number of at least 0"],
};

// The same checks without Mongoose, for a tool that reads claims before
// anything runs. Each gives what is wrong in words, and nothing when all is
// well. A claim that is left out is not checked, as in the schema.
export const validateCallerHmac = (value) =>
  typeof value == "string" && isCallerHmac(value)
    ? []
    : ["callerHmac must be 64 lowercase hexadecimal characters."];

export const validateClaims = (claims) => {
  if (claims == undefined) return [];
  if (typeof claims != "object" || Array.isArray(claims))
    return ["claims must be a map."];
  return Object.entries(claimRules)
    .filter(([key, [valid]]) => claims[key] != undefined && !valid(claims[key]))
    .map(([key, [, expectation]]) => `claims.${key} must be ${expectation}.`);
};

const open = { _id: false, strict: false, minimize: false };

// The caller supplies the Schema constructor, so the schema belongs to the
// caller's Mongoose instance and this package needs no dependency on it.
export default (Schema) =>
  new Schema(
    {
      // The caller, named by a keyed hash of its address. An address itself
      // is never kept, so nothing else is taken here.
      callerHmac: {
        type: String,
        validate: isCallerHmac,
      },
      id: String,
      claims: {
        type: new Schema(
          {
            iss: String,
            aud: {
              type: Object,
              validate: claimRules.aud[0],
            },
            sub: String,
            exp: numericDate,
            iat: numericDate,
            nbf: numericDate,
            jti: String,
            principal: {
              type: new Schema(
                {
                  root: String,
                  service: String,
                  network: String,
                },
                { _id: false, minimize: false },
              ),
            },
            act: {
              type: Object,
              validate: claimRules.act[0],
            },
            scopes: {
              type: Object,
              validate: isStringArray,
            },
            allowedRoots: {
              type: Object,
              validate: isStringArray,
            },
            maxCost: {
              type: Object,
              validate: claimRules.maxCost[0],
            },
          },
          open,
        ),
      },
      path: {
        type: [
          new Schema(
            {
              name: String,
              id: String,
              domain: String,
              service: String,
              network: { type: String, required: true },
              host: { type: String, required: true },
              procedure: { type: String, required: true },
              hash: { type: String, required: true },
              issued: timestamp,
              timestamp,
            },
            open,
          ),
        ],
        default: undefined,
      },
    },
    { _id: false, minimize: false },
  );
