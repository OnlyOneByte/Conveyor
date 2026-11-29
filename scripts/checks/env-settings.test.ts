import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../..");
const SOURCES = [
  "packages/api/src/**/*.ts",
  "packages/worker/src/**/*.ts",
  "packages/shared/src/**/*.ts",
  "plugins/*/*/src/**/*.ts",
];
const SETTING_PREFIX = /^(CONVEYOR|ELEGOO|MOONRAKER|PRINTER|UPLOAD|MAX_UPLOAD|WORKER)_/;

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

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const ENV_READ = /\benv(?:\.([A-Z][A-Z0-9_]+)|\[\s*"([A-Z][A-Z0-9_]+)"\s*\])/g;
const QUOTED = /"([A-Z][A-Z0-9]*_[A-Z0-9_]+)"/g;

const sourceFiles = () =>
  SOURCES.flatMap((glob) => [...new Bun.Glob(glob).scanSync({ cwd: ROOT })]).filter(
    (file) => !file.endsWith(".test.ts") && !file.includes("node_modules"),
  );

function namesIn(text: string): string[] {
  const read = [...text.matchAll(ENV_READ)].map((m) => m[1] ?? m[2] ?? "");
  const quoted = [...text.matchAll(QUOTED)].map((m) => m[1] ?? "");
  return [...read, ...quoted.filter((name) => SETTING_PREFIX.test(name))];
}

const matches = (text: string, pattern: RegExp) =>
  new Set([...text.matchAll(pattern)].map((m) => m[1] ?? ""));

const code = new Set(sourceFiles().flatMap((file) => namesIn(read(file))));
const docs = matches(read("docs/self-hosting.md"), /^\| `([A-Z][A-Z0-9_]+)` \|/gm);
const example = matches(read(".env.example"), /^([A-Z][A-Z0-9_]+)=/gm);
const compose = matches(read("docker-compose.yml"), /^ {6}- ([A-Z][A-Z0-9_]+)=/gm);

const settings = [...code].filter((n) => !(n in INTERNAL)).sort();
const missing = (names: string[], from: Set<string>) => names.filter((n) => !from.has(n));

describe("every setting the api and worker read", () => {
  test("has a row in the self-hosting settings table", () => {
    expect(missing(settings, docs)).toEqual([]);
  });

  test("is in .env.example and passed by docker-compose.yml, unless it is docs-only", () => {
    const passable = settings.filter((n) => !(n in DOCS_ONLY));
    expect(missing(passable, compose)).toEqual([]);
    expect(
      missing(
        passable.filter((n) => !(n in FIXED_IN_COMPOSE)),
        example,
      ),
    ).toEqual([]);
  });

  test("nothing documented or passed is a name the code no longer reads", () => {
    const listed = [...new Set([...docs, ...example, ...compose])];
    const stale = listed.filter((n) => !code.has(n) && !(n in NOT_READ_BY_CODE)).sort();
    expect(stale).toEqual([]);
  });

  test("each exception names something the code still reads, with a reason", () => {
    for (const list of [INTERNAL, DOCS_ONLY, FIXED_IN_COMPOSE]) {
      for (const [name, why] of Object.entries(list)) {
        expect({ name, read: code.has(name), why: why.length > 0 }).toEqual({
          name,
          read: true,
          why: true,
        });
      }
    }
    for (const name of Object.keys(DOCS_ONLY))
      expect({ name, documented: docs.has(name) }).toEqual({ name, documented: true });
  });
});
