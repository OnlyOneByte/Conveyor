import { z } from "zod";
import type { JobStatusEvent } from "./events.js";
import { JOB_STATES } from "./job.js";

const stageSchema = z.enum(["generator", "slicer", "transport"]);

export const statusEventSchema = z.object({
  jobId: z.string(),
  state: z.enum(JOB_STATES),
  at: z.number(),
  seq: z.number().optional(),
  stage: stageSchema.nullable().optional(),
  progress: z.number().optional(),
  message: z.string().optional(),
  error: z.object({ stage: stageSchema, reason: z.string() }).optional(),
  timings: z
    .array(
      z.object({
        stage: stageSchema,
        enteredAt: z.number(),
        durationMs: z.number().optional(),
      }),
    )
    .optional(),
  print: z
    .object({
      layer: z.number().int().nonnegative().optional(),
      layers: z.number().int().positive().optional(),
      secondsLeft: z.number().nonnegative().optional(),
    })
    .optional(),
  bytesSent: z.number().int().nonnegative().optional(),
  bytesTotal: z.number().int().nonnegative().optional(),
});

export function parseStatusEvent(raw: string | null | undefined): JobStatusEvent | undefined {
  if (!raw) return undefined;
  try {
    const parsed = statusEventSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
