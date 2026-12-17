// A local npm registry for a release's archives. It serves each archive it
// holds, from a release bundle or from `npm publish`, with the SRI of its
// bytes, and passes every other package through to the npm registry, with
// every tarball URL at its own origin. The release writer resolves locks
// through it before anything is published; tests and the no-publish proof
// publish to it and install from it. It keeps nothing after it is closed.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { fetchFresh } from "./registry.js";

const npmRegistry = "https://registry.npmjs.org";

export const sri = (bytes) =>
  `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
const sha1 = (bytes) => createHash("sha1").update(bytes).digest("hex");

// The archive's own manifest: package/package.json in the gzipped tar.
export const archiveManifest = (bytes) => {
  const tar = gunzipSync(bytes);
  for (let at = 0; at + 512 <= tar.length;) {
    const name = tar.toString("utf8", at, at + 100).replace(/\0.*$/s, "");
    const size = parseInt(tar.toString("utf8", at + 124, at + 136), 8) || 0;
    if (name == "package/package.json")
      return JSON.parse(tar.toString("utf8", at + 512, at + 512 + size));
    if (!name) break;
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error("The archive has no package/package.json.");
};

// Serves in this process: `records` are a bundle's {name, version, file};
// `upstream` is the registry passed through to, or null for none. `lag`
// is how many reads of each uploaded version answer as if it were not
// there yet, as npm does while it processes an upload: of its version
// document, its packument and its tarball, counted apart.
const serve = async ({
  records = [],
  upstream = npmRegistry,
  lag = {},
} = {}) => {
  // name -> version -> { manifest, bytes }
  const held = new Map();
  // `${name}@${version}` -> reads still to hide, by kind
  const lagging = new Map();
  const hidden = (name, version, kind) => {
    const left = lagging.get(`${name}@${version}`);
    if (!left?.[kind]) return false;
    left[kind]--;
    return true;
  };
  const hold = (bytes) => {
    const manifest = archiveManifest(bytes);
    const versions = held.get(manifest.name) ?? new Map();
    if (versions.has(manifest.version)) return false;
    versions.set(manifest.version, { manifest, bytes });
    held.set(manifest.name, versions);
    return true;
  };
  for (const { file } of records) hold(readFileSync(file));

  let origin;
  const tarball = (name, version) =>
    `${origin}/${name}/-/${name.split("/").at(-1)}-${version}.tgz`;
  const own = (name, version, { manifest, bytes }) => ({
    ...manifest,
    _id: `${name}@${version}`,
    dist: {
      tarball: tarball(name, version),
      integrity: sri(bytes),
      shasum: sha1(bytes),
    },
  });
  // Upstream's answer, or null where it has none.
  const passed = async (path) => {
    if (!upstream) return null;
    const response = await fetchFresh(`${upstream}${path}`);
    if (response.status == 404) return null;
    if (!response.ok) throw new Error(`${upstream}${path}: ${response.status}`);
    return response;
  };
  const packument = async (name) => {
    const response = await passed(`/${name.replace("/", "%2f")}`);
    const base = response
      ? await response.json()
      : { name, versions: {}, "dist-tags": {}, time: {} };
    for (const [version, entry] of Object.entries(base.versions ?? {}))
      entry.dist = { ...entry.dist, tarball: tarball(name, version) };
    for (const [version, archive] of held.get(name) ?? []) {
      if (hidden(name, version, "packument")) continue;
      base.versions[version] = own(name, version, archive);
      base["dist-tags"] = { ...base["dist-tags"], latest: version };
    }
    return base;
  };

  const server = createServer(async (request, response) => {
    const send = (status, body, type = "application/json") => {
      response.writeHead(status, { "content-type": type });
      response.end(
        typeof body == "string" || Buffer.isBuffer(body)
          ? body
          : JSON.stringify(body),
      );
    };
    try {
      const path = decodeURIComponent(new URL(request.url, origin).pathname);
      const parts = path.slice(1).split("/");
      const name = parts[0].startsWith("@")
        ? parts.splice(0, 2).join("/")
        : parts.shift();
      if (request.method == "PUT") {
        const body = JSON.parse(
          await new Promise((done) => {
            const chunks = [];
            request.on("data", (chunk) => chunks.push(chunk));
            request.on("end", () => done(Buffer.concat(chunks)));
          }),
        );
        const [attachment] = Object.values(body._attachments ?? {});
        const bytes = Buffer.from(attachment.data, "base64");
        const { version } = archiveManifest(bytes);
        const sent = body.versions?.[version]?.dist?.integrity;
        if (sent && sent != sri(bytes)) return send(400, "integrity");
        if (
          held.get(name)?.has(version) ||
          (await passed(`/${name}/${version}`))
        )
          return send(409, {
            error: `Cannot publish over previously staged version "${version}"`,
          });
        hold(bytes);
        lagging.set(`${name}@${version}`, { ...lag });
        return send(201, { ok: true });
      }
      if (parts[0] == "-" && parts.length == 2) {
        const version = parts[1].slice(
          `${name.split("/").at(-1)}-`.length,
          -".tgz".length,
        );
        const archive = held.get(name)?.get(version);
        if (archive && hidden(name, version, "tarball"))
          return send(404, { error: "Not found" });
        if (archive)
          return send(200, archive.bytes, "application/octet-stream");
        const upstreamed = await passed(path);
        if (!upstreamed) return send(404, { error: "Not found" });
        return send(
          200,
          Buffer.from(await upstreamed.arrayBuffer()),
          "application/octet-stream",
        );
      }
      if (parts.length == 1) {
        const archive = held.get(name)?.get(parts[0]);
        if (archive && hidden(name, parts[0], "version"))
          return send(404, `"version not found: ${parts[0]}"`);
        if (archive) return send(200, own(name, parts[0], archive));
        // Upstream's own answer for the version, not its whole packument.
        const upstreamed = await passed(`/${name}/${parts[0]}`);
        if (!upstreamed) return send(404, `"version not found: ${parts[0]}"`);
        const entry = await upstreamed.json();
        entry.dist = { ...entry.dist, tarball: tarball(name, parts[0]) };
        return send(200, entry);
      }
      const whole = await packument(name);
      return Object.keys(whole.versions).length
        ? send(200, whole)
        : send(404, { error: "Not found" });
    } catch (error) {
      send(500, { error: error.message });
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${server.address().port}`;
  return { url: origin };
};

// Serves in a process of its own, so that a caller blocked on Yarn or npm
// is still answered. Resolves once it listens.
export const start = ({ records = [], upstream = npmRegistry, lag } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        JSON.stringify({ records, upstream, lag }),
      ],
      // Its stdin closes with this process, and so does it.
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    child.once("error", reject);
    child.once("exit", (code) =>
      reject(new Error(`The registry stand-in exited (${code}).`)),
    );
    createInterface({ input: child.stdout }).once("line", (url) =>
      resolve({
        url,
        close: () =>
          new Promise((done) => {
            child.removeAllListeners("exit");
            child.once("exit", done);
            child.kill();
          }),
      }),
    );
  });

if (process.argv[1] == fileURLToPath(import.meta.url)) {
  const { url } = await serve(JSON.parse(process.argv[2] ?? "{}"));
  process.stdin.on("end", () => process.exit()).resume();
  process.stdout.write(`${url}\n`);
}
