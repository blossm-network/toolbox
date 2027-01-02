// Stands in for @blossm/gcp-token: there is no metadata server to ask, so a
// call between procedures carries no identity token, as in a local build.
export const resetCache = () => {};

export default async () => null;
