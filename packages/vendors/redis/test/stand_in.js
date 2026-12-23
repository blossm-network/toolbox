// A disposable stand-in for a Redis server: enough of the protocol for the
// cache (AUTH, CLIENT, SET with EX, GET, EXPIRE), with real expiry. It is not
// Redis, so it proves the client's behaviour, not a real server's.
import net from "node:net";
import tls from "node:tls";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Throwaway certificates, made for one run and deleted with their keys.
export const certificates = () => {
  const dir = mkdtempSync(join(tmpdir(), "redis-stand-in-"));
  const openssl = (...args) =>
    execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  const key = (name) =>
    openssl(
      ...["genpkey", "-algorithm", "EC", "-pkeyopt"],
      ...["ec_paramgen_curve:prime256v1", "-out", name],
    );
  const authority = (name) => {
    key(`${name}.key`);
    openssl(
      ...["req", "-x509", "-new", "-sha256", "-key", `${name}.key`, "-days", "1"],
      ...["-subj", `/CN=${name}`, "-out", `${name}.pem`],
    );
    return readFileSync(join(dir, `${name}.pem`), "utf8");
  };
  const server = (name, subjectAltName) => {
    key(`${name}.key`);
    openssl(
      ...["req", "-new", "-key", `${name}.key`, "-subj", `/CN=${name}`],
      ...["-out", `${name}.csr`],
    );
    writeFileSync(join(dir, `${name}.ext`), `subjectAltName=${subjectAltName}`);
    openssl(
      ...["x509", "-req", "-sha256", "-in", `${name}.csr`, "-CA", "authority.pem"],
      ...["-CAkey", "authority.key", "-CAcreateserial", "-days", "1"],
      ...["-extfile", `${name}.ext`, "-out", `${name}.pem`],
    );
    return {
      key: readFileSync(join(dir, `${name}.key`), "utf8"),
      cert: readFileSync(join(dir, `${name}.pem`), "utf8"),
    };
  };
  try {
    return {
      authority: authority("authority"),
      otherAuthority: authority("other"),
      server: server("server", "IP:127.0.0.1"),
      misnamedServer: server("misnamed", "DNS:elsewhere.test"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// One complete command (an array of bulk strings) from the buffer, nothing if
// it is not all there yet, or an error if the bytes are not a command at all,
// as a TLS handshake sent to a plaintext server is not.
const parse = (buffer) => {
  // A line is a marker and a count; one still arriving may be a prefix of that.
  const line = (from, marker) => {
    const end = buffer.indexOf("\r\n", from);
    const text = buffer.toString("latin1", from, end < 0 ? undefined : end);
    const shape = end < 0 ? `\\${marker}\\d*\\r?` : `\\${marker}\\d+`;
    if ((end >= 0 || text) && !new RegExp(`^${shape}$`).test(text))
      throw new Error("not a command");
    return end < 0 ? null : { count: Number(text.slice(1)), end };
  };
  const head = line(0, "*");
  if (!head) return;
  if (head.count === 0) throw new Error("not a command");
  const args = [];
  let offset = head.end + 2;
  for (let count = head.count; count > 0; count--) {
    const size = line(offset, "$");
    if (!size) return;
    const start = size.end + 2;
    const end = start + size.count;
    if (buffer.length < end + 2) return;
    args.push(buffer.toString("utf8", start, end));
    offset = end + 2;
  }
  return { args, rest: buffer.subarray(offset) };
};

export const standIn = async ({ password, key, cert, port = 0 } = {}) => {
  const entries = new Map();
  const sockets = new Set();
  const commands = [];
  // Every byte received, to show what a client was willing to send.
  const received = [];
  const behaviour = {
    silent: false,
    dropOn: undefined,
    wrongTypeKey: undefined,
    refuseWrites: undefined,
  };
  const live = (name) => {
    const entry = entries.get(name);
    if (entry && entry.expiresAt <= Date.now()) entries.delete(name);
    return entries.get(name);
  };
  const reply = (session, [name, ...args]) => {
    const command = name.toUpperCase();
    if (command === "AUTH") {
      session.authenticated = args.at(-1) === password;
      return session.authenticated
        ? "+OK\r\n"
        : "-WRONGPASS invalid username-password pair or user is disabled.\r\n";
    }
    if (!session.authenticated) return "-NOAUTH Authentication required.\r\n";
    commands.push(command);
    if (args[0] !== undefined && args[0] === behaviour.wrongTypeKey)
      return "-WRONGTYPE Operation against a key holding the wrong kind of value\r\n";
    if (command === "CLIENT") return "+OK\r\n";
    if (command === "SET" && behaviour.refuseWrites)
      return `-${behaviour.refuseWrites} writes are refused\r\n`;
    if (command === "SET" && args[2] === "EX" && args.length === 4) {
      entries.set(args[0], {
        value: args[1],
        expiresAt: Date.now() + Number(args[3]) * 1000,
      });
      return "+OK\r\n";
    }
    if (command === "GET") {
      const entry = live(args[0]);
      return entry
        ? `$${Buffer.byteLength(entry.value)}\r\n${entry.value}\r\n`
        : "$-1\r\n";
    }
    if (command === "EXPIRE") {
      const entry = live(args[0]);
      if (entry) entry.expiresAt = Date.now() + Number(args[1]) * 1000;
      return entry ? ":1\r\n" : ":0\r\n";
    }
    return "-ERR unknown command\r\n";
  };
  const serve = (socket) => {
    const session = { authenticated: password === undefined };
    let buffer = Buffer.alloc(0);
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      received.push(chunk);
      if (session.unreadable) return;
      buffer = Buffer.concat([buffer, chunk]);
      try {
        for (let next = parse(buffer); next; next = parse(buffer)) {
          buffer = next.rest;
          if (next.args[0].toUpperCase() === behaviour.dropOn)
            return socket.destroy();
          if (behaviour.silent) continue;
          socket.write(reply(session, next.args));
        }
      } catch {
        // Recorded above and otherwise ignored.
        session.unreadable = true;
      }
    });
  };
  const server = key
    ? tls.createServer({ key, cert }, serve)
    : net.createServer(serve);
  server.on("tlsClientError", () => {});
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    entries,
    commands,
    connections: () => sockets.size,
    received: () => Buffer.concat(received).toString("latin1"),
    behaviour,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(resolve);
      }),
  };
};
