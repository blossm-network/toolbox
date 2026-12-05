// A caller's token is passed between services in this header, never in a
// query string: query strings are written to request logs.
export const header = "blossm-token";

// A request made for a user by a service on another network carries that
// network's own token here, beside the user's: the network vouches for it.
export const networkHeader = "blossm-network-token";

export default (req) => req.headers[header];
