import type { JobState, StageTiming } from "./job.js";
import type { Stage } from "./plugins.js";

export interface PrintProgress {
  layer?: number;
  layers?: number;
  secondsLeft?: number;
}

export interface JobStatusEvent {
  jobId: string;
  state: JobState;
  stage?: Stage | null;
  progress?: number;
  message?: string;
  error?: { stage: Stage; reason: string };
  timings?: StageTiming[];
  print?: PrintProgress;
  bytesSent?: number;
  bytesTotal?: number;
  at: number;
  seq?: number;
}

export const JOB_QUEUE = "conveyor-jobs";

export const JOB_STREAM_CLOSE = {
  finished: 1000,
  failed: 1011,
  busy: 1013,
  restarting: 1012,
  sessionEnded: 4401,
  unknownJob: 4404,
} as const;

export function jobChannel(jobId: string): string {
  return `job:${jobId}:status`;
}

export function jobSnapshotKey(jobId: string): string {
  return `job:${jobId}`;
}

export const ACTIVE_JOBS_KEY = "jobs:active";
