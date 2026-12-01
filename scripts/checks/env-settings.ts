import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Service = "api" | "worker";

export const ROOT = join(import.meta.dir, "../..");
const SOURCES: [string, Service | "shared"][] = [
  ["packages/api/src/**/*.ts", "api"],
  ["packages/worker/src/**/*.ts", "worker"],
  ["plugins/*/*/src/**/*.ts", "worker"],
  ["packages/shared/src/**/*.ts", "shared"],
];
const SETTING_PREFIX = /^(CONVEYOR|ELEGOO|MOONRAKER|PRINTER|UPLOAD|MAX_UPLOAD|WORKER)_/;

export const SHARED_READERS: Record<string, Service[]> = {
  CONVEYOR_QUEUE: ["api", "worker"],
  CONVEYOR_SECRETS_KEY: ["api", "worker"],
  CONVEYOR_RETENTION_DAYS: ["api", "worker"],
  PRINTER_ADDRESS_ALLOW: ["api", "worker"],
  CONVEYOR_UPLOADS_MAX_BYTES: ["api"],
  MAX_UPLOAD_BYTES: ["api"],
  UPLOAD_TIMEOUT_MS: ["api"],
  UPLOAD_IDLE_TIMEOUT_MS: ["api"],
  CONVEYOR_UPLOAD_TIMEOUT_MS: ["worker"],
  CONVEYOR_ENGINE_TIMEOUT_MS: ["worker"],
  DATA_DIR: ["api", "worker"],
  DB_PATH: ["api", "worker"],
  CONVEYOR_SEED_DEMO_PRINTERS: ["api", "worker"],
  UPLOAD_DIR: ["api", "worker"],
  ORCA_BIN: ["worker"],
  PRUSA_BIN: ["worker"],
  OPENSCAD_BIN: ["worker"],
};

export const INTERNAL: Record<string, string> = {
  DB_PATH: "Compose and the images fix the database path",
  DATA_DIR: "Compose and the images fix the data folder",
  UPLOAD_DIR: "derived from DATA_DIR; set only by tests and development",
  REDIS_URL: "Compose points it at its own redis service",
  PORT: "Compose fixes the api's listen port behind Caddy",
  CONVEYOR_PROFILES_ROOT: "Compose mounts ./profiles at a fixed path",
  CONVEYOR_ENGINE_STUB: "tests and development only",
  CONVEYOR_SEED_DEMO_PRINTERS: "tests, development and the visual stack only",
  ORCA_BIN: "set by the worker image",
  ORCA_DATADIR: "set by the worker image",
  OPENSCAD_BIN: "set by the worker image",
  PRUSA_BIN: "path to a local PrusaSlicer, outside the images",
  GRIDFINITY_SCAD: "path to the bundled gridfinity source, for development",
};

export const DOCS_ONLY: Record<string, string> = {
  CONVEYOR_SESSION_TTL_MS: "read only outside Compose",
  CONVEYOR_COOKIE_INSECURE: "local development over plain HTTP only",
  MOONRAKER_POLL_MS: "read only outside Compose",
};

export const FIXED_IN_COMPOSE: Record<string, string> = {
  CONVEYOR_HOST: "the api image and Compose listen on 0.0.0.0",
  CONVEYOR_TRUSTED_PROXIES: "Compose trusts its own Caddy address",
};

export const NOT_READ_BY_CODE: Record<string, string> = {
  CONVEYOR_BIND: "Compose publishes Caddy's ports on it",
  ORCA_ENABLE: "a build argument of the worker image",
};

export const GENERIC_PARSERS: Record<string, { key: string; why: string }> = {
  "packages/worker/src/heartbeat.ts": {
    key: "envVar",
    why: "reads each engine path its callers name in quotes",
  },
  "plugins/transports/moonraker/src/poll.ts": {
    key: "name",
    why: "positiveSetting; callers pass quoted names",
  },
  "plugins/transports/elegoo/src/settings.ts": {
    key: "name",
    why: "wholeSetting; callers pass *_ENV constants",
  },
};

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const ENV_DOTTED = /\benv\??\.([A-Z][A-Z0-9_]+)/g;
const ENV_INDEXED = /\benv\??\.?\[([^\]]*)\]/g;
const DESTRUCTURED = /\{([^{}]*)\}\s*=\s*(?:process\.|Bun\.)?env\b/g;
const PATTERN = /\{([^{}]*)\}\s*(?:=(?![=>])|:|\))/g;
const QUOTED = /"([A-Z][A-Z0-9]*_[A-Z0-9_]+)"/g;
const PROPERTY = /(?<=[A-Za-z0-9_$)\]])\.([A-Z][A-Z0-9]*_[A-Z0-9_]+)\b/g;
const ENV_CONSTANT = /\b[A-Z0-9_]*_ENV\s*=\s*"([A-Z][A-Z0-9_]+)"/g;

const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1] ?? "");

function keyName(text: string, key: string): string | undefined {
  const quoted = key.match(/^"([A-Z][A-Z0-9_]+)"$/)?.[1];
  if (quoted || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return quoted;
  return text.match(new RegExp(`\\b${key}\\s*=\\s*"([A-Z][A-Z0-9_]+)"`))?.[1];
}

const parts = (text: string, pattern: RegExp) =>
  all(text, pattern).flatMap((list) =>
    list.split(",").map((part) => part.split(/[:=]/)[0]?.trim() ?? ""),
  );

export function namesIn(text: string): { names: string[]; unresolved: string[] } {
  const destructured = parts(text, DESTRUCTURED);
  const keys = all(text, ENV_INDEXED).map((key) => key.trim());
  const prefixed = [...all(text, QUOTED), ...all(text, PROPERTY), ...parts(text, PATTERN)];
  const names = [
    ...all(text, ENV_DOTTED),
    ...destructured.filter((n) => /^[A-Z][A-Z0-9_]+$/.test(n)),
    ...keys.map((key) => keyName(text, key)).filter((n): n is string => n !== undefined),
    ...prefixed.filter((n) => SETTING_PREFIX.test(n)),
    ...all(text, ENV_CONSTANT),
  ];
  return {
    names: [...new Set(names)],
    unresolved: keys.filter((key) => keyName(text, key) === undefined),
  };
}

const sourceFiles = (): [string, Service | "shared"][] =>
  SOURCES.flatMap(([glob, owner]) =>
    [...new Bun.Glob(glob).scanSync({ cwd: ROOT })]
      .filter((file) => !file.endsWith(".test.ts") && !file.includes("node_modules"))
      .map((file): [string, Service | "shared"] => [file, owner]),
  );

export function unnamedKeys(file: string, keys: string[]) {
  const allowed = GENERIC_PARSERS[file]?.key;
  return {
    allowedSeen: allowed !== undefined && keys.includes(allowed),
    unresolved: keys.filter((key) => key !== allowed).map((key) => `${file}: env[${key}]`),
  };
}

function scan() {
  const readers = new Map<string, Set<Service | "shared">>();
  const unresolved: string[] = [];
  const allowedSeen = new Set<string>();
  for (const [file, owner] of sourceFiles()) {
    const found = namesIn(read(file));
    const result = unnamedKeys(file, found.unresolved);
    if (result.allowedSeen) allowedSeen.add(file);
    unresolved.push(...result.unresolved);
    for (const name of found.names) readers.set(name, (readers.get(name) ?? new Set()).add(owner));
  }
  return { readers, unresolved, allowedSeen };
}

export const { readers, unresolved, allowedSeen } = scan();
export const code = new Set(readers.keys());

export function servicesOf(name: string): Service[] {
  const owners = readers.get(name) ?? new Set();
  const direct = [...owners].filter((o): o is Service => o !== "shared");
  return [
    ...new Set([...direct, ...(owners.has("shared") ? (SHARED_READERS[name] ?? []) : [])]),
  ].sort();
}

const matches = (text: string, pattern: RegExp) =>
  new Set([...text.matchAll(pattern)].map((m) => m[1] ?? ""));

export const docs = matches(read("docs/self-hosting.md"), /^\| `([A-Z][A-Z0-9_]+)` \|/gm);
export const example = matches(read(".env.example"), /^([A-Z][A-Z0-9_]+)=/gm);
const compose: unknown = Bun.YAML.parse(read("docker-compose.yml"));

function environmentOf(service: string, file: unknown = compose): string[] {
  if (typeof file !== "object" || file === null || !("services" in file)) return [];
  const services = file.services;
  if (typeof services !== "object" || services === null || !(service in services)) return [];
  const entry: unknown = Reflect.get(services, service);
  if (typeof entry !== "object" || entry === null || !("environment" in entry)) return [];
  const lines = entry.environment;
  return Array.isArray(lines) ? lines.filter((l): l is string => typeof l === "string") : [];
}

const passedTo = (service: string) =>
  new Set(environmentOf(service).map((line) => line.split("=")[0] ?? ""));
export const PASSED: Record<Service, Set<string>> = {
  api: passedTo("api"),
  worker: passedTo("worker"),
};

export const DEV_ONLY: Record<string, string> = {
  CONVEYOR_ENGINE_STUB: "replaces the engines with stubs that print nothing",
  CONVEYOR_SEED_DEMO_PRINTERS: "seeds placeholder printers into a new database",
};

export const SHIPPED = [
  "docker-compose.yml",
  ".env.example",
  "scripts/docker-entrypoint.sh",
  ...[...new Bun.Glob("packages/*/Dockerfile").scanSync({ cwd: ROOT })].sort(),
];

export const PRELOADS: Record<string, RegExp> = {
  "test-env": /test-env/,
  "--preload": /--preload\b/,
  "--require": /--require\b/,
  "--import": /--import\b/,
  "bun -r": /\bbun\b[^\n;&|]*?[ \t"']-r["'\s=]/,
  BUN_OPTIONS: /\bBUN_OPTIONS\b/,
};

const joined = (text: string) => text.replace(/\\\r?\n/g, " ");

export const devOnlyIn = (path: string, text = read(path)) => [
  ...Object.keys(DEV_ONLY)
    .filter((name) => new RegExp(`\\b${name}\\b`).test(text))
    .map((name) => `${path}: ${name}`),
  ...Object.entries(PRELOADS)
    .filter(([, pattern]) => pattern.test(joined(text)))
    .map(([name]) => `${path}: ${name}`),
];

function preloadKeys(node: unknown, at: string[]): string[] {
  if (typeof node !== "object" || node === null || Array.isArray(node)) return [];
  return Object.entries(node).flatMap(([key, value]) => [
    ...(key === "preload" ? [[...at, key].join(".")] : []),
    ...preloadKeys(value, [...at, key]),
  ]);
}

export const preloadsOutsideTest = (text = read("bunfig.toml")) =>
  preloadKeys(Bun.TOML.parse(text), []).filter((path) => path !== "test.preload");

export const settings = [...code].filter((n) => !(n in INTERNAL)).sort();
export const missing = (names: string[], from: Set<string>) => names.filter((n) => !from.has(n));

export function composeValueProblems(service: string, file: unknown = compose): string[] {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const line of environmentOf(service, file)) {
    const [name = "", ...rest] = line.split("=");
    const value = rest.join("=");
    if (seen.has(name)) problems.push(`${service}: ${name} is passed twice`);
    seen.add(name);
    if (value === "") problems.push(`${service}: ${name} is passed a fixed empty value`);
    const own = new RegExp(`^\\$\\{${name}(:-[^}]*)?\\}$`);
    if (!(name in INTERNAL) && !(name in FIXED_IN_COMPOSE) && !own.test(value)) {
      problems.push(`${service}: ${name}=${value} doesn't pass \${${name}}`);
    }
  }
  return problems;
}
