Finds the token a request carries: a Bearer or Basic token from the
Authorization header, and the token kept in the cookie named `cookieKey`.

A signed token is larger than the roughly 4096 bytes a browser keeps per
cookie, so `cookie.js` keeps a value in parts named `name`, `name.1`, `name.2`
and so on. `write(req, res, name, value, options)` sets the parts and clears
any further part the request still carries from a longer value.
`clear(req, res, name, options)` clears every part the request carries.
`read(cookies, name)` joins the parts, and is what the default export uses.
