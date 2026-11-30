import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "../packages/shared/test/helpers/temp.ts";

const SCRIPT = join(import.meta.dir, "os-refresh-key.sh");
const SUITES = [
  "debian/bookworm",
  "debian/bookworm-updates",
  "debian-security/bookworm-security",
  "debian/trixie",
  "debian/trixie-updates",
  "debian-security/trixie-security",
];
const dirs = tempDirs("conveyor-os-refresh-key-");

const FAKE_CURL = `#!/bin/bash
url="\${@: -1}"
path="\${url#https://deb.debian.org/}"
file="$FAKE_ARCHIVE/\${path//\\//_}"
[ -f "$file" ] || exit 22
cat "$file"
`;

const sum = (seed: string) => seed.repeat(64).slice(0, 64);

function inRelease(date: string, packages: string, arches = ["amd64", "arm64"]): string {
  const rows = arches.map((arch) => ` ${sum(packages)}  2562880 main/binary-${arch}/Packages`);
  return [
    "-----BEGIN PGP SIGNED MESSAGE-----",
    `Date: ${date}`,
    "SHA256:",
    ` ${sum("e")}        0 contrib/Contents-amd64`,
    ...rows,
    ` ${sum("d")}   383916 main/binary-amd64/Packages.xz`,
    "-----BEGIN PGP SIGNATURE-----",
    "",
  ].join("\n");
}

type Archive = Record<string, string>;

const archive = (date: string, change: Partial<Archive> = {}): Archive =>
  Object.fromEntries(SUITES.map((s) => [s, change[s] ?? inRelease(date, "a")]));

const tools = (names: string[], bin: string) => {
  for (const name of names) {
    const real = Bun.which(name);
    if (!real) throw new Error(`the host has no ${name}`);
    symlinkSync(real, join(bin, name));
  }
};

async function key(served: Archive, hashTools = ["sha256sum"]) {
  const dir = realpathSync(await dirs());
  const bin = join(dir, "bin");
  const files = join(dir, "archive");
  mkdirSync(bin);
  mkdirSync(files);
  for (const [suite, body] of Object.entries(served))
    writeFileSync(
      join(files, `${suite.replace("/", "/dists/")}/InRelease`.replaceAll("/", "_")),
      body,
    );
  writeFileSync(join(bin, "curl"), FAKE_CURL);
  chmodSync(join(bin, "curl"), 0o755);
  tools(["sed", "grep", "cat", ...hashTools], bin);
  const run = Bun.spawnSync([Bun.which("bash") ?? "bash", SCRIPT], {
    cwd: dir,
    env: { PATH: bin, FAKE_ARCHIVE: files },
  });
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() };
}

describe("os-refresh-key.sh keys the OS layer on Debian's package lists", () => {
  test("a new Date line with the same package lists keeps the key", async () => {
    const first = await key(archive("Sun, 29 Nov 2026 19:22:32 UTC"));
    const later = await key(archive("Mon, 30 Nov 2026 07:00:00 UTC"));
    expect(first.code).toBe(0);
    expect(first.out).toMatch(/^[0-9a-f]{16}\n$/);
    expect(later.out).toBe(first.out);
  });

  test("a changed package list in any one suite changes the key", async () => {
    const before = await key(archive("Sun, 29 Nov 2026 19:22:32 UTC"));
    for (const suite of SUITES) {
      const changed = { [suite]: inRelease("Sun, 29 Nov 2026 19:22:32 UTC", "b") };
      const after = await key(archive("Sun, 29 Nov 2026 19:22:32 UTC", changed));
      expect([suite, after.code, after.out === before.out]).toEqual([suite, 0, false]);
    }
  });

  test("with only shasum, as on macOS, the key is the same as with sha256sum", async () => {
    const linux = await key(archive("Sun, 29 Nov 2026 19:22:32 UTC"));
    const mac = await key(archive("Sun, 29 Nov 2026 19:22:32 UTC"), ["shasum", "perl"]);
    expect([mac.code, mac.out]).toEqual([0, linux.out]);
  });

  test("with no hash tool it fails and prints no key", async () => {
    const run = await key(archive("Sun, 29 Nov 2026 19:22:32 UTC"), []);
    expect([run.code, run.out]).toEqual([1, ""]);
    expect(run.err).toContain("neither sha256sum nor shasum is installed");
  });

  test("a suite whose InRelease lacks an architecture's package list fails, with no key", async () => {
    const broken = { "debian/trixie": inRelease("Sun, 29 Nov 2026 19:22:32 UTC", "a", ["amd64"]) };
    const run = await key(archive("Sun, 29 Nov 2026 19:22:32 UTC", broken));
    expect([run.code, run.out]).toEqual([1, ""]);
    expect(run.err).toContain("debian/dists/trixie/InRelease lists no SHA256");
  });

  test("the release job picks the key before it logs in to GHCR, so a failed fetch holds no token", async () => {
    const release = await Bun.file(
      join(import.meta.dir, "..", ".github/workflows/release.yml"),
    ).text();
    const build = release.slice(0, release.indexOf("Build and push by digest"));
    expect(build.indexOf("id: refresh")).toBeGreaterThan(-1);
    expect(build.indexOf("id: refresh")).toBeLessThan(build.indexOf("Log in to GHCR"));
    expect(build).toContain("key=$(scripts/os-refresh-key.sh)");
  });

  test("a suite that can't be fetched fails, with no key", async () => {
    const served = archive("Sun, 29 Nov 2026 19:22:32 UTC");
    delete served["debian-security/trixie-security"];
    const run = await key(served);
    expect(run.code).not.toBe(0);
    expect(run.out).toBe("");
  });
});
