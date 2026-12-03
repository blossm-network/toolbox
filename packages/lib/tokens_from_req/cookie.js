// A browser keeps about 4096 bytes per cookie, its name and attributes
// included, and a signed token is larger than that. So a value is kept in
// parts: `name`, then `name.1`, `name.2` and so on.
const PART = 3800;

const part = (name, index) => (index ? `${name}.${index}` : name);

// The parts a request carries, in order, up to the first one missing.
const stored = (cookies = {}, name) => {
  const names = [];
  while (cookies[part(name, names.length)] !== undefined)
    names.push(part(name, names.length));
  return names;
};

export const read = (cookies, name) => {
  const names = stored(cookies, name);
  if (names.length) return names.map((n) => cookies[n]).join("");
};

export const write = (req, res, name, value, options = {}) => {
  const parts = value.match(new RegExp(`.{1,${PART}}`, "gs"));
  parts.forEach((value, index) =>
    res.cookie(part(name, index), value, options),
  );
  // A shorter value must not be read with the tail of a longer one. Express
  // clears with the options given, and an expiry among them would keep it.

  const { expires, ...rest } = options;
  for (const stale of stored(req.cookies, name).slice(parts.length))
    res.clearCookie(stale, rest);
};

export const clear = (req, res, name, options) => {
  for (const n of new Set([name, ...stored(req.cookies, name)]))
    res.clearCookie(n, options);
};
