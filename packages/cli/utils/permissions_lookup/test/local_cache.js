// Imported before anything that loads the cache, so these tests use the
// process-local cache whatever Redis configuration the environment carries.
for (const name of ["REDIS_CONNECTION", "REDIS_PASSWORD"])
  delete process.env[name];
