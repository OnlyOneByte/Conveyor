import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const AUTH_TEST_PASSWORD = "auth-unit-test-password";
export const AUTH_TEST_SECRET = "auth-unit-test-secret-auth-unit-test-secret";

const KEYS = ["CONVEYOR_AUTH", "CONVEYOR_PASSWORD", "CONVEYOR_AUTH_SECRET", "DB_PATH", "DATA_DIR"];

export function useAuthTestEnv(prefix: string): { dir: string; restore(): void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const previous = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    CONVEYOR_AUTH: "enabled",
    CONVEYOR_PASSWORD: AUTH_TEST_PASSWORD,
    CONVEYOR_AUTH_SECRET: AUTH_TEST_SECRET,
    DB_PATH: join(dir, "conveyor.db"),
    DATA_DIR: dir,
  });
  return {
    dir,
    restore() {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
