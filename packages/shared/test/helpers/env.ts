const QUEUE_ENV_KEYS = ["CONVEYOR_QUEUE", "CONVEYOR_QUEUE_UNSTABLE"];

export function inheritedEnv(
  env: Record<string, string | undefined> = process.env,
): Record<string, string | undefined> {
  const kept = { ...env };
  for (const key of QUEUE_ENV_KEYS) delete kept[key];
  return kept;
}
