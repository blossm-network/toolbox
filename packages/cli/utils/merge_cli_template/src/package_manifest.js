import fs from "fs-extra";
import path from "path";
import scripts from "./package_scripts.js";

// A build's package.json: the kind's base manifest with the procedure's own
// dependencies over it. A package the build runs with is not also a
// development one.
export const packageManifest = ({ config, baseConfig }) => {
  const dependencies = {
    ...baseConfig.dependencies,
    ...(config.dependencies || {}),
  };
  const devDependencies = {
    ...baseConfig.devDependencies,
    ...config.devDependencies,
  };

  for (const key in dependencies) {
    if (key in devDependencies) delete devDependencies[key];
  }

  return {
    type: "module",
    main: "index.js",
    scripts,
    dependencies,
    devDependencies,
  };
};

export default ({ config, baseConfig, workingDir }) => {
  const packagePath = path.resolve(workingDir, "package.json");
  fs.writeFileSync(
    packagePath,
    JSON.stringify(packageManifest({ config, baseConfig })),
  );
};
