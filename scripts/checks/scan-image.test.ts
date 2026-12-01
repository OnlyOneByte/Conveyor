import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tempDirs } from "../../packages/shared/test/helpers/temp.ts";

const ROOT = realpathSync(join(import.meta.dir, "..", ".."));
const SCRIPT = join(import.meta.dir, "scan-image.sh");
const PINNED = /(^| )aquasec\/trivy@sha256:[0-9a-f]{64} /;
const TRIVY =
  "aquasec/trivy@sha256:bcc376de8d77cfe086a917230e818dc9f8528e3c852f7b1aff648949b6258d1c";
const IMAGE = "example.test/image-under-scan:1";
const dirs = tempDirs("conveyor-scan-image-");

type Fails = "nothing" | "scan" | "db" | "sarif";

const FAKE_DOCKER = `#!/usr/bin/env bash
{ printf '%s\\037' "$@"; printf '\\n'; } >> "$FAKE_CALLS"
case "$FAKE_FAILS:$*" in
  db:*--download-db-only*) exit 1 ;;
  scan:*"--exit-code 1"*) exit 1 ;;
  sarif:*"--format sarif"*) exit 1 ;;
esac
`;

interface Run {
  cache?: string;
  fails?: Fails;
  script?: string;
}

async function runWithFakeDocker({
  cache = "cache/trivy",
  fails = "nothing",
  script = SCRIPT,
}: Run) {
  const dir = realpathSync(await dirs());
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const calls = join(dir, "calls.txt");
  writeFileSync(join(bin, "docker"), FAKE_DOCKER);
  writeFileSync(join(bin, "sleep"), "#!/usr/bin/env bash\n");
  chmodSync(join(bin, "docker"), 0o755);
  chmodSync(join(bin, "sleep"), 0o755);
  const run = Bun.spawnSync(["bash", script, IMAGE], {
    cwd: dir,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      TRIVY_CACHE: cache,
      HOME: dir,
      GITHUB_STEP_SUMMARY: "",
      FAKE_CALLS: calls,
      FAKE_FAILS: fails,
    },
  });
  const lines = existsSync(calls) ? readFileSync(calls, "utf8").split("\n").filter(Boolean) : [];
  const argv = lines.map((line) => line.split("\x1f").slice(0, -1));
  const made = argv.map((args) => args.join(" "));
  return { dir, code: run.exitCode, argv, calls: made, stderr: run.stderr.toString() };
}

describe("scan-image.sh passes only a clean scan", () => {
  test("a clean scan exits 0 after exactly these four docker runs, argument for argument", async () => {
    const { dir, code, argv } = await runWithFakeDocker({});
    const run = [
      "run",
      "--rm",
      "-v",
      "/var/run/docker.sock:/var/run/docker.sock",
      "-v",
      `${dir}/cache/trivy:/root/.cache/trivy`,
      "-v",
      `${ROOT}/.github/image-scan-allowlist.yaml:/allowlist.yaml:ro`,
      TRIVY,
      "image",
      "--quiet",
    ];
    expect(code).toBe(0);
    expect(argv).toEqual([
      [...run, "--download-db-only"],
      [...run, "--download-java-db-only"],
      [
        ...run,
        "--skip-db-update",
        "--skip-java-db-update",
        "--scanners",
        "vuln",
        "--ignore-unfixed",
        "--severity",
        "CRITICAL,HIGH",
        "--ignorefile",
        "/allowlist.yaml",
        "--show-suppressed",
        "--exit-code",
        "1",
        "--format",
        "table",
        IMAGE,
      ],
      [
        ...run,
        "--skip-db-update",
        "--skip-java-db-update",
        "--scanners",
        "vuln",
        "--ignore-unfixed",
        "--severity",
        "CRITICAL,HIGH",
        "--ignorefile",
        "/allowlist.yaml",
        "--exit-code",
        "0",
        "--format",
        "sarif",
        IMAGE,
      ],
    ]);
  });

  test("every Trivy run uses an image pinned by digest, never a tag", async () => {
    const { calls } = await runWithFakeDocker({});
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toMatch(PINNED);
  });

  test("an absolute TRIVY_CACHE is used as given", async () => {
    const absolute = join(await dirs(), "abs-cache");
    const { calls } = await runWithFakeDocker({ cache: absolute });
    expect(calls[0]).toContain(`-v ${absolute}:/root/.cache/trivy`);
  });
});

describe("scan-image.sh fails closed", () => {
  test("a scan that finds something exits non-zero and names the allowlist", async () => {
    const { code, calls, stderr } = await runWithFakeDocker({ fails: "scan" });
    expect(code).not.toBe(0);
    expect(calls).toHaveLength(4);
    expect(stderr).toContain("doesn't accept");
  });

  test("a SARIF report Trivy couldn't write exits non-zero after a clean scan", async () => {
    const { code, calls, stderr } = await runWithFakeDocker({ fails: "sarif" });
    expect(code).not.toBe(0);
    expect(calls).toHaveLength(4);
    expect(stderr).toContain("couldn't write the SARIF report");
  });

  test("a database download that keeps failing exits non-zero after three tries, without scanning", async () => {
    const { code, calls } = await runWithFakeDocker({ fails: "db" });
    expect(code).not.toBe(0);
    expect(calls.filter((call) => call.includes("--download-db-only"))).toHaveLength(3);
    expect(calls.filter((call) => call.includes("--exit-code"))).toEqual([]);
  });

  test("a missing allowlist exits non-zero before running Trivy", async () => {
    const tree = realpathSync(await dirs());
    mkdirSync(join(tree, "scripts", "checks"), { recursive: true });
    const copy = join(tree, "scripts", "checks", "scan-image.sh");
    copyFileSync(SCRIPT, copy);
    const { code, calls, stderr } = await runWithFakeDocker({ script: copy });
    expect(code).not.toBe(0);
    expect(calls).toEqual([]);
    expect(stderr).toContain(`no allowlist at ${tree}/.github/image-scan-allowlist.yaml`);
  });
});
