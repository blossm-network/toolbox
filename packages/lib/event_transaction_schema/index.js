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

const isNonEmptyString = (value) => typeof value == "string" && value.length > 0;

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
        validate: (value) => /^[0-9a-f]{64}$/.test(value),
      },
      id: String,
      claims: {
        type: new Schema(
          {
            iss: String,
            aud: {
              type: Object,
              validate: (value) =>
                typeof value == "string" ||
                (Array.isArray(value) &&
                  value.every((audience) => typeof audience == "string")),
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
              validate: (value) => isValidAct(value),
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
              validate: (value) =>
                typeof value == "number" &&
                Number.isFinite(value) &&
                value >= 0,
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
