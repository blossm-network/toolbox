import fs from "fs-extra";
import path from "path";
import scripts from "./package_scripts.js";

// An exact registry version, such as 1.2.3 or 1.2.3-rc.1: no range, tag,
// URL or path. The pattern is the one the SemVer 2.0 specification gives.
const semver =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
export const exactVersion = (spec) => semver.test(spec);

const sorted = (object) =>
  Object.fromEntries(
    Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1)),
  );

// A build's package.json: the kind's base manifest with the procedure's own
// dependencies added, each at an exact version. What the CLI release names
// it resolved and locked itself, so blossm.yaml adds only other packages. A
// package the build runs with is not also a development one.
export const packageManifest = ({ config, baseConfig, release }) => {
  const generator = {
    ...baseConfig.dependencies,
    ...baseConfig.devDependencies,
  };
  for (const section of ["dependencies", "devDependencies"])
    for (const [name, spec] of Object.entries(config[section] || {})) {
      if (Object.hasOwn(generator, name))
        throw new Error(
          `blossm.yaml ${section}.${name} is a package the CLI release already names; leave it out.`,
        );
      if (!exactVersion(spec))
        throw new Error(
          `blossm.yaml ${section}.${name} is ${spec}, not an exact version such as 1.2.3.`,
        );
    }

  const dependencies = {
    ...baseConfig.dependencies,
    ...config.dependencies,
  };
  const devDependencies = {
    ...baseConfig.devDependencies,
    ...config.devDependencies,
  };

  for (const key in dependencies) {
    if (key in devDependencies) delete devDependencies[key];
  }

  return {
    private: true,
    type: "module",
    main: "index.js",
    packageManager: release.packageManager,
    blossm: {
      generator: "@blossm/cli",
      version: release.cliVersion,
      lockSchema: release.schema,
    },
    scripts,
    dependencies: sorted(dependencies),
    devDependencies: sorted(devDependencies),
  };
};

export default ({ config, baseConfig, release, workingDir }) => {
  const manifest = packageManifest({ config, baseConfig, release });
  fs.writeFileSync(
    path.resolve(workingDir, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
};
