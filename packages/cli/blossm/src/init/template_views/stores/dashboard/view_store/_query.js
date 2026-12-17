/**
 * This file is optional. Get rid of the leading underscore _ from the file's name to require it.
 * It can be used to customize your get queries to the view store.
 *
 * The function takes in the request's query param, already decoded, or {} when there is none,
 * and its whole return value is the filter run against the view store.
 * Return the filter itself, not { query, sort }.
 *
 * Sorting is a separate hook: sort.js.
 *
 */

// export default (query) => {
//   return { name: query.firstName + query.lastName };
// };

export default (query) => query;
