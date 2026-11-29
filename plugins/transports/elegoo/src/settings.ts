import { StageError } from "@conveyor/shared";

type Env = Record<string, string | undefined>;

export const STATUS_TIMEOUT_ENV = "ELEGOO_STATUS_TIMEOUT_MS";
export const STATUS_TIMEOUT_MS = 10 * 60 * 1000;
export const STATUS_TIMEOUT_MAX_MS = 24 * 60 * 60 * 1000;
export const WS_PORT_ENV = "ELEGOO_WS_PORT";
export const WS_PORT = 3030;

export function wholeSetting(
  env: Env,
  name: string,
  fallback: number,
  [min, max]: [number, number],
  unit = "",
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : Number.NaN;
  if (value >= min && value <= max) return value;
  throw new StageError(
    "transport",
    `${name} must be a whole number${unit} from ${min} to ${max}, got ${raw}`,
  );
}

export const statusTimeoutMs = (env: Env = process.env): number =>
  wholeSetting(
    env,
    STATUS_TIMEOUT_ENV,
    STATUS_TIMEOUT_MS,
    [1, STATUS_TIMEOUT_MAX_MS],
    " of milliseconds",
  );

export const wsPort = (env: Env = process.env): number =>
  wholeSetting(env, WS_PORT_ENV, WS_PORT, [1, 65535]);
