import { describe, expect, test } from "bun:test";
import { DEV_ONLY, devOnlyIn, PRELOADS, preloadsOutsideTest, SHIPPED } from "./env-settings.ts";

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
    expect(Object.keys(PRELOADS)).toEqual([
      "test-env",
      "--preload",
      "--require",
      "--import",
      "bun -r",
      "BUN_OPTIONS",
    ]);
  });

  test("--require, --import and a -r on a continued line are refused", () => {
    const dockerfile = "packages/api/Dockerfile";
    expect(devOnlyIn(dockerfile, 'CMD ["bun", "--require=./x.ts", "src/index.ts"]\n')).toEqual([
      `${dockerfile}: --require`,
    ]);
    expect(devOnlyIn(dockerfile, "CMD bun --import ./x.ts src/index.ts\n")).toEqual([
      `${dockerfile}: --import`,
    ]);
    expect(devOnlyIn(dockerfile, "CMD bun \\\n    -r ./x.ts \\\n    src/index.ts\n")).toEqual([
      `${dockerfile}: bun -r`,
    ]);
    expect(devOnlyIn(dockerfile, "CMD bun \\\r\n  -r ./x.ts src/index.ts\n")).toEqual([
      `${dockerfile}: bun -r`,
    ]);
  });

  test("a -r that belongs to another command on a bun line passes", () => {
    const dockerfile = "packages/worker/Dockerfile";
    expect(devOnlyIn(dockerfile, "RUN bun install && cp -r dist /app\n")).toEqual([]);
    expect(devOnlyIn(dockerfile, "RUN bun run build; rm -r tmp | cat\n")).toEqual([]);
    expect(devOnlyIn(dockerfile, "RUN bun install \\\n && cp -r dist /app\n")).toEqual([]);
    expect(devOnlyIn("x", "bun\n-r ./x.ts\n")).toEqual([]);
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
