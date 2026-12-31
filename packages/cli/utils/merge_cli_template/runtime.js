// Owns the runtime versions used by Toolbox and generated services.
export const nodeVersion = "26.15.1";
export const nodeImage = `node:${nodeVersion}@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21`;
export const nodeSlimImage = `node:${nodeVersion}-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e`;
export const mongoImage =
  "mongo:8.0.34@sha256:b9924c330a8bbc5800fe9c69f04a84e221eca7b28fd049a0354147d9908fa142";
export const postgresImage =
  "postgres:17.12@sha256:b60e90042aa6b8dbecd58e224b3e36114dbf8ad754465264c2476ad58a86e45c";
export const dockerImage =
  "docker:29.9.2-cli@sha256:5e6baf67325a79f64ed3bed6863954d5e05d0f3d4e57cbdb14809346814bbfdb";
