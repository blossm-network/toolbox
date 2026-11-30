// A caller's token is passed between services in this header, never in a
// query string: query strings are written to request logs.
export const header = "blossm-token";

export default (req) => req.headers[header];
