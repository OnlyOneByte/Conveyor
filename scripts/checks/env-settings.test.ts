import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  allowedSeen,
  code,
  composeValueProblems,
  DEV_ONLY,
  DOCS_ONLY,
  devOnlyIn,
  docs,
  example,
  FIXED_IN_COMPOSE,
  GENERIC_PARSERS,
  INTERNAL,
  missing,
  NOT_READ_BY_CODE,
  namesIn,
  PASSED,
  PRELOADS,
  preloadsOutsideTest,
  ROOT,
  readers,
  SHARED_READERS,
  SHIPPED,
  servicesOf,
  settings,
  unnamedKeys,
  unresolved,
} from "./env-settings.ts";

describe("dev-only settings stay out of what ships", () => {
  test("docker-compose.yml, .env.example, the entrypoint and every Dockerfile are checked", () => {
    expect(SHIPPED).toEqual([
      "docker-compose.yml",
      ".env.example",
      "scripts/docker-entrypoint.sh",
      "packages/api/Dockerfile",
      "packages/web/Dockerfile",
      "packages/worker/Dockerfile",
    ]);
  });

  test("none of them names a dev-only setting", () => {
    expect(SHIPPED.flatMap((path) => devOnlyIn(path))).toEqual([]);
  });

  test("a Compose line or Dockerfile ENV that sets one is refused", () => {
    const compose = "services:\n  api:\n    environment:\n      - CONVEYOR_SEED_DEMO_PRINTERS=1\n";
    expect(devOnlyIn("docker-compose.yml", compose)).toEqual([
      "docker-compose.yml: CONVEYOR_SEED_DEMO_PRINTERS",
    ]);
    expect(devOnlyIn("packages/worker/Dockerfile", "ENV CONVEYOR_ENGINE_STUB=1\n")).toEqual([
      "packages/worker/Dockerfile: CONVEYOR_ENGINE_STUB",
    ]);
    expect(devOnlyIn("x", "ENV CONVEYOR_ENGINE_STUBBED=1\n")).toEqual([]);
  });

  test("an entrypoint export or .env.example line that sets one is refused", () => {
    const entrypoint = '#!/bin/sh\nexport CONVEYOR_ENGINE_STUB=1\nexec "$@"\n';
    expect(devOnlyIn("scripts/docker-entrypoint.sh", entrypoint)).toEqual([
      "scripts/docker-entrypoint.sh: CONVEYOR_ENGINE_STUB",
    ]);
    expect(devOnlyIn(".env.example", "CONVEYOR_SEED_DEMO_PRINTERS=1\n")).toEqual([
      ".env.example: CONVEYOR_SEED_DEMO_PRINTERS",
    ]);
    expect(Object.keys(DEV_ONLY).length).toBeGreaterThan(0);
  });

  test("a preload of the test setup, or a way to add one, is refused", () => {
    const cmd = 'CMD ["bun", "--preload", "./scripts/test-env.ts", "src/index.ts"]\n';
    expect(devOnlyIn("packages/api/Dockerfile", cmd)).toEqual([
      "packages/api/Dockerfile: test-env",
      "packages/api/Dockerfile: --preload",
    ]);
    const options = '#!/bin/sh\nexport BUN_OPTIONS="--smol"\nexec "$@"\n';
    expect(devOnlyIn("scripts/docker-entrypoint.sh", options)).toEqual([
      "scripts/docker-entrypoint.sh: BUN_OPTIONS",
    ]);
    expect(
      devOnlyIn("packages/worker/Dockerfile", 'CMD ["bun", "-r", "./x.ts", "y.ts"]\n'),
    ).toEqual(["packages/worker/Dockerfile: bun -r"]);
    const compose = "    command: bun -r ./setup.ts src/index.ts\n";
    expect(devOnlyIn("docker-compose.yml", compose)).toEqual(["docker-compose.yml: bun -r"]);
    expect(devOnlyIn(".env.example", "PRELOAD=./scripts/test-env.ts\n")).toEqual([
      ".env.example: test-env",
    ]);
    expect(devOnlyIn("x", 'RUN test -r "$ORCA_DATADIR" && bunx foo -rf\n')).toEqual([]);
    expect(Object.keys(PRELOADS)).toEqual(["test-env", "--preload", "bun -r", "BUN_OPTIONS"]);
  });
});

describe("bunfig.toml, which the api and worker images read on every start", () => {
  test("preloads only under [test]", () => {
    expect(preloadsOutsideTest()).toEqual([]);
  });

  test("a top-level or other table's preload is refused", () => {
    const top =
      'preload = ["./scripts/test-env.ts"]\n\n[test]\npreload = ["./scripts/test-env.ts"]\n';
    expect(preloadsOutsideTest(top)).toEqual(["preload"]);
    expect(preloadsOutsideTest('[run]\npreload = ["./x.ts"]\n')).toEqual(["run.preload"]);
    expect(preloadsOutsideTest('[test]\npreload = ["./scripts/test-env.ts"]\n')).toEqual([]);
  });
});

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
    expect(Object.keys(GENERIC_PARSERS).filter((f) => !allowedSeen.has(f))).toEqual([]);
  });
});

describe("docker-compose.yml's environment lines", () => {
  test("pass each setting's own value once, never a fixed empty one", () => {
    const services = ["caddy", "api", "worker"];
    expect(services.flatMap((s) => composeValueProblems(s))).toEqual([]);
  });

  test("a repeated key, an empty value and another variable's value each fail", () => {
    const ref = (name: string) => `$\{${name}}`;
    const lines = [
      `WORKER_CONCURRENCY=${ref("WORKER_CONCURRENCY:-1")}`,
      `WORKER_CONCURRENCY=${ref("WORKER_CONCURRENCY:-1")}`,
      "ELEGOO_WS_PORT=",
      `MOONRAKER_API_KEY=${ref("ELEGOO_WS_PORT")}`,
      `CONVEYOR_LOG=${ref("CONVEYOR_LOG")}`,
      "DB_PATH=/data/conveyor.db",
    ];
    const file = { services: { worker: { environment: lines } } };
    expect(composeValueProblems("worker", file)).toEqual([
      "worker: WORKER_CONCURRENCY is passed twice",
      "worker: ELEGOO_WS_PORT is passed a fixed empty value",
      `worker: ELEGOO_WS_PORT= doesn't pass ${ref("ELEGOO_WS_PORT")}`,
      `worker: MOONRAKER_API_KEY=${ref("ELEGOO_WS_PORT")} doesn't pass ${ref("MOONRAKER_API_KEY")}`,
    ]);
  });
});

describe("the generic-parser exception", () => {
  test("allows only its own parameter name, and records that it's still used", () => {
    const file = "packages/worker/src/heartbeat.ts";
    expect(unnamedKeys(file, ["envVar", "k"])).toEqual({
      allowedSeen: true,
      unresolved: [`${file}: env[k]`],
    });
    expect(unnamedKeys(file, ["k"]).allowedSeen).toBe(false);
    expect(unnamedKeys("packages/worker/src/other.ts", ["envVar"]).unresolved).toEqual([
      "packages/worker/src/other.ts: env[envVar]",
    ]);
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
    const found = namesIn(text);
    expect(found.names.sort()).toEqual(
      ["CONVEYOR_A", "CONVEYOR_B", "CONVEYOR_C", "ELEGOO_F", "FOO_D", "FOO_E"].sort(),
    );
    expect(found.unresolved).toEqual(["unknownName"]);
  });

  test("sees destructured reads with a default, renamed or not", () => {
    const text = 'const { CONVEYOR_X = "1", FOO_Y: y = "2", FOO_Z } = process.env;';
    expect(namesIn(text).names.sort()).toEqual(["CONVEYOR_X", "FOO_Y", "FOO_Z"]);
  });

  test("sees optional chaining and a prefixed setting read off an env under another name", () => {
    const text = [
      'const a = process.env?.CONVEYOR_P; const b = env?.["CONVEYOR_Q"];',
      "const read = (source: Env) => source.MOONRAKER_R;",
    ].join("\n");
    expect(namesIn(text)).toEqual({
      names: ["CONVEYOR_P", "CONVEYOR_Q", "MOONRAKER_R"],
      unresolved: [],
    });
  });

  test("sees prefixed names destructured from Bun.env, another object or a typed parameter", () => {
    const text = [
      "const { CONVEYOR_U, DATA_DIR } = Bun.env; const { MOONRAKER_V: v = 1 } = source;",
      "function read({ ELEGOO_W, LOG_LEVEL }: Env) {}",
      "const pick = ({ PRINTER_Y }) => PRINTER_Y;",
    ].join("\n");
    expect(namesIn(text).names.sort()).toEqual(
      ["CONVEYOR_U", "DATA_DIR", "ELEGOO_W", "MOONRAKER_V", "PRINTER_Y"].sort(),
    );
  });

  test("reports every env key it can't name: members, templates, concatenation", () => {
    const text = [
      'const KEYS = { probe: "LOG_LEVEL" }; process.env[KEYS.probe];',
      'process.env[`CONVEYOR_T`]; env["X_" + kind]; env?.[k];',
    ].join("\n");
    expect(namesIn(text).unresolved).toEqual(["KEYS.probe", "`CONVEYOR_T`", '"X_" + kind', "k"]);
  });
});
