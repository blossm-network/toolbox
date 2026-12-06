// Statuses the integration suite expects that differ between stores. A store
// replaces this file with its own. Mongo rejects an invalid value while
// saving it, which surfaces as a server error.
export default { invalidValueStatus: 500 };
