import findError from "./find_error.js";
import string from "./string.js";

// Valid dotted hostname (labels of letters/digits/inner hyphens, non-numeric final label).
const DOMAIN_PATTERN =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i;

export default (domain, { optional, fn, title = "domain", path } = {}) => {
  const err = findError([
    string(domain, {
      fn: (domain) => DOMAIN_PATTERN.test(domain) && (!fn || fn(domain)),
      optional,
      title,
      path,
    }),
  ]);

  if (err) return err;
};
