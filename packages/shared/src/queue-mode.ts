export type QueueMode = "redis" | "sqlite";

export function queueMode(env: Record<string, string | undefined>): QueueMode {
  const mode = env.CONVEYOR_QUEUE || "sqlite";
  if (mode === "redis" || mode === "sqlite") return mode;
  throw new Error(`CONVEYOR_QUEUE must be sqlite or redis, got ${mode}`);
}
