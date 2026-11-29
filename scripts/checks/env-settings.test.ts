import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Service = "api" | "worker";

const ROOT = join(import.meta.dir, "../..");
const SOURCES: [string, Service | "shared"][] = [
  ["packages/api/src/**/*.ts", "api"],
  ["packages/worker/src/**/*.ts", "worker"],
  ["plugins/*/*/src/**/*.ts", "worker"],
  ["packages/shared/src/**/*.ts", "shared"],
];
const SETTING_PREFIX = /^(CONVEYOR|ELEGOO|MOONRAKER|PRINTER|UPLOAD|MAX_UPLOAD|WORKER)_/;

const SHARED_READERS: Record<string, Service[]> = {
  CONVEYOR_QUEUE: ["api", "worker"],
  CONVEYOR_QUEUE_UNSTABLE: ["api", "worker"],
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
  UPLOAD_DIR: ["api", "worker"],
  ORCA_BIN: ["worker"],
  PRUSA_BIN: ["worker"],
  OPENSCAD_BIN: ["worker"],
};

const INTERNAL: Record<string, string> = {
  DB_PATH: "Compose and the images fix the database path",
  DATA_DIR: "Compose and the images fix the data folder",
  UPLOAD_DIR: "derived from DATA_DIR; set only by tests and development",
  REDIS_URL: "Compose points it at its own redis service",
  PORT: "Compose fixes the api's listen port behind Caddy",
  CONVEYOR_PROFILES_ROOT: "Compose mounts ./profiles at a fixed path",
  CONVEYOR_ENGINE_STUB: "tests and development only",
  ORCA_BIN: "set by the worker image",
  ORCA_DATADIR: "set by the worker image",
  OPENSCAD_BIN: "set by the worker image",
  PRUSA_BIN: "path to a local PrusaSlicer, outside the images",
  GRIDFINITY_SCAD: "path to the bundled gridfinity source, for development",
};

const DOCS_ONLY: Record<string, string> = {
  CONVEYOR_SESSION_TTL_MS: "read only outside Compose",
  CONVEYOR_COOKIE_INSECURE: "local development over plain HTTP only",
  MOONRAKER_POLL_MS: "read only outside Compose",
};

const FIXED_IN_COMPOSE: Record<string, string> = {
  CONVEYOR_HOST: "the api image and Compose listen on 0.0.0.0",
  CONVEYOR_TRUSTED_PROXIES: "Compose trusts its own Caddy address",
};

const NOT_READ_BY_CODE: Record<string, string> = {
  CONVEYOR_BIND: "Compose publishes Caddy's ports on it",
  ORCA_ENABLE: "a build argument of the worker image",
};

const GENERIC_PARSERS: Record<string, string> = {
  "packages/worker/src/heartbeat.ts": "reads each engine path its callers name in quotes",
  "plugins/transports/moonraker/src/poll.ts": "positiveSetting; callers pass quoted names",
  "plugins/transports/elegoo/src/settings.ts": "wholeSetting; callers pass *_ENV constants",
};

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const ENV_READ = /\benv(?:\.([A-Z][A-Z0-9_]+)|\[\s*"([A-Z][A-Z0-9_]+)"\s*\])/g;
const ENV_BY_NAME = /\benv\[\s*([A-Za-z_][A-Za-z0-9_]*)\s*\]/g;
const DESTRUCTURED = /\{([^{}]*)\}\s*=\s*(?:process\.)?env\b/g;
const QUOTED = /"([A-Z][A-Z0-9]*_[A-Z0-9_]+)"/g;
const ENV_CONSTANT = /\b[A-Z0-9_]*_ENV\s*=\s*"([A-Z][A-Z0-9_]+)"/g;

function namesIn(text: string): { names: string[]; unresolved: string[] } {
  const direct = [...text.matchAll(ENV_READ)].map((m) => m[1] ?? m[2] ?? "");
  const destructured = [...text.matchAll(DESTRUCTURED)].flatMap((m) =>
    (m[1] ?? "").split(",").map((part) => part.split(/[:=]/)[0]?.trim() ?? ""),
  );
  const byName = [...text.matchAll(ENV_BY_NAME)].map((m) => m[1] ?? "");
  const constant = (id: string) =>
    text.match(new RegExp(`\\b${id}\\s*=\\s*"([A-Z][A-Z0-9_]+)"`))?.[1];
  const quoted = [...text.matchAll(QUOTED)].map((m) => m[1] ?? "");
  const conventional = [...text.matchAll(ENV_CONSTANT)].map((m) => m[1] ?? "");
  const names = [
    ...direct,
    ...destructured.filter((n) => /^[A-Z][A-Z0-9_]+$/.test(n)),
    ...byName.map(constant).filter((n): n is string => n !== undefined),
    ...quoted.filter((n) => SETTING_PREFIX.test(n)),
    ...conventional,
  ];
  return {
    names: [...new Set(names)],
    unresolved: byName.filter((id) => constant(id) === undefined),
  };
}

const sourceFiles = (): [string, Service | "shared"][] =>
  SOURCES.flatMap(([glob, owner]) =>
    [...new Bun.Glob(glob).scanSync({ cwd: ROOT })]
      .filter((file) => !file.endsWith(".test.ts") && !file.includes("node_modules"))
      .map((file): [string, Service | "shared"] => [file, owner]),
  );

function scan() {
  const readers = new Map<string, Set<Service | "shared">>();
  const unresolved: string[] = [];
  for (const [file, owner] of sourceFiles()) {
    const found = namesIn(read(file));
    const named = file in GENERIC_PARSERS ? [] : found.unresolved;
    unresolved.push(...named.map((id) => `${file}: env[${id}]`));
    for (const name of found.names) readers.set(name, (readers.get(name) ?? new Set()).add(owner));
  }
  return { readers, unresolved };
}

const { readers, unresolved } = scan();
const code = new Set(readers.keys());

function servicesOf(name: string): Service[] {
  const owners = readers.get(name) ?? new Set();
  const direct = [...owners].filter((o): o is Service => o !== "shared");
  return [
    ...new Set([...direct, ...(owners.has("shared") ? (SHARED_READERS[name] ?? []) : [])]),
  ].sort();
}

const matches = (text: string, pattern: RegExp) =>
  new Set([...text.matchAll(pattern)].map((m) => m[1] ?? ""));

const docs = matches(read("docs/self-hosting.md"), /^\| `([A-Z][A-Z0-9_]+)` \|/gm);
const example = matches(read(".env.example"), /^([A-Z][A-Z0-9_]+)=/gm);
const compose: unknown = Bun.YAML.parse(read("docker-compose.yml"));

function environmentOf(service: string): string[] {
  if (typeof compose !== "object" || compose === null || !("services" in compose)) return [];
  const services = compose.services;
  if (typeof services !== "object" || services === null || !(service in services)) return [];
  const entry: unknown = Reflect.get(services, service);
  if (typeof entry !== "object" || entry === null || !("environment" in entry)) return [];
  const lines = entry.environment;
  return Array.isArray(lines) ? lines.filter((l): l is string => typeof l === "string") : [];
}

const passedTo = (service: string) =>
  new Set(environmentOf(service).map((line) => line.split("=")[0] ?? ""));
const PASSED: Record<Service, Set<string>> = { api: passedTo("api"), worker: passedTo("worker") };

const settings = [...code].filter((n) => !(n in INTERNAL)).sort();
const missing = (names: string[], from: Set<string>) => names.filter((n) => !from.has(n));

describe("every setting the api and worker read", () => {
  test("every env read names its setting, so the scan sees it", () => {
    expect(unresolved).toEqual([]);
  });

  test("a setting read in shared code says which services read it", () => {
    const shared = [...readers].filter(([, o]) => o.has("shared")).map(([n]) => n);
    expect(shared.filter((n) => !(n in SHARED_READERS)).sort()).toEqual([]);
  });

  test("has a row in the self-hosting settings table", () => {
    expect(missing(settings, docs)).toEqual([]);
  });

  test("is passed by docker-compose.yml to each service that reads it, unless docs-only", () => {
    const gaps = settings
      .filter((n) => !(n in DOCS_ONLY))
      .flatMap((n) =>
        servicesOf(n)
          .filter((s) => !PASSED[s].has(n))
          .map((s) => `${s}: ${n}`),
      );
    expect(gaps).toEqual([]);
  });

  test("no Compose service is passed a setting it doesn't read", () => {
    const extra = (["api", "worker"] as const).flatMap((s) =>
      [...PASSED[s]].filter((n) => !servicesOf(n).includes(s)).map((n) => `${s}: ${n}`),
    );
    expect(extra.sort()).toEqual([]);
  });

  test("is in .env.example, unless docs-only or fixed in Compose", () => {
    const listable = settings.filter((n) => !(n in DOCS_ONLY) && !(n in FIXED_IN_COMPOSE));
    expect(missing(listable, example)).toEqual([]);
  });

  test("nothing documented or listed is a name the code no longer reads", () => {
    const listed = [...new Set([...docs, ...example])];
    expect(listed.filter((n) => !code.has(n) && !(n in NOT_READ_BY_CODE)).sort()).toEqual([]);
  });

  test("each exception names something the code still reads", () => {
    const lists = [INTERNAL, DOCS_ONLY, FIXED_IN_COMPOSE, SHARED_READERS];
    const dead = lists.flatMap((list) => Object.keys(list).filter((n) => !code.has(n)));
    expect(dead).toEqual([]);
    expect(missing(Object.keys(DOCS_ONLY), docs)).toEqual([]);
    expect(Object.keys(GENERIC_PARSERS).filter((f) => !existsSync(join(ROOT, f)))).toEqual([]);
  });
});

describe("the scan", () => {
  test("sees dotted, bracketed, destructured and constant-named reads", () => {
    const text = [
      'const a = env.CONVEYOR_A; const b = process.env["CONVEYOR_B"];',
      "const { CONVEYOR_C, FOO_D: d } = process.env;",
      'const NAME = "FOO_E"; const e = env[NAME];',
      'positive("ELEGOO_F", 1); const g = env[unknownName];',
    ].join("\n");
    expect(namesIn(text)).toEqual({
      names: ["CONVEYOR_A", "CONVEYOR_B", "CONVEYOR_C", "FOO_D", "FOO_E", "ELEGOO_F"],
      unresolved: ["unknownName"],
    });
  });

  test("sees destructured reads with a default, renamed or not", () => {
    const text = 'const { CONVEYOR_X = "1", FOO_Y: y = "2", FOO_Z } = process.env;';
    expect(namesIn(text).names).toEqual(["CONVEYOR_X", "FOO_Y", "FOO_Z"]);
  });
});
