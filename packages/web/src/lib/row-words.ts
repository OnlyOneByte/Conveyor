import type { JobHistoryEntry } from "./api";
import { failureText } from "./job-failure";
import { clip, plainNote } from "./job-notes";

export const NOTE_CHARS = 120;

export const rowWords = (entry: JobHistoryEntry) => ({
  why:
    entry.state === "failed" && entry.error
      ? failureText(entry.error.stage, entry.error.reason).detail
      : undefined,
  note: clip(plainNote(entry.notes), NOTE_CHARS),
});

export type RowWords = typeof rowWords;
