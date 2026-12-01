import { expect, test } from "bun:test";
import { joinNotes, note, notesText, noteText, storedNotes } from "./job-notes.ts";

const busy = note("profileNotRemoved", "EBUSY");
const unread = note("filamentNotRead", "no such file");
const cancel = note("cannotStop", "moonraker cancel failed: 500; check the printer");
const unclosed = note("streamNotClosed");
const text = (...notes: Parameters<typeof notesText>[0]) => notesText(notes);

test("joins the failure, the first attempt's notes and this attempt's, in that order", () => {
  expect<string | undefined>(
    joinNotes(noteText(note("resumeError", "socket closed")), text(busy), [unread]),
  ).toBe(
    `${noteText(note("resumeError", "socket closed"))}; ${noteText(busy)}; ${noteText(unread)}`,
  );
  expect(joinNotes(undefined, undefined, [])).toBeUndefined();
});

test("keeps one copy of a note two attempts both wrote", () => {
  expect<string | undefined>(joinNotes(undefined, text(busy, unread), [unread])).toBe(
    `${noteText(busy)}; ${noteText(unread)}`,
  );
});

test("keeps a note that only appears inside another note's detail", () => {
  const inside = note("cannotStop", "status stream did not close cleanly");
  expect<string | undefined>(joinNotes(undefined, text(inside), [unclosed])).toBe(
    `${noteText(inside)}; ${noteText(unclosed)}`,
  );
});

test("never changes a note whose detail contains the separator", () => {
  const failure = noteText(
    note("resumeError", "the printer went back to standby; check the printer"),
  );
  const joined = joinNotes(failure, text(cancel), [unclosed]);
  expect<string | undefined>(joined).toBe(`${failure}; ${noteText(cancel)}; ${noteText(unclosed)}`);
  expect<string | undefined>(joinNotes(undefined, undefined, [cancel, unclosed])).toBe(
    text(cancel, unclosed),
  );
});

test("reads stored notes back, an empty column as none", () => {
  expect<string | undefined>(storedNotes(noteText(busy))).toBe(noteText(busy));
  expect(storedNotes("")).toBeUndefined();
  expect(storedNotes(null)).toBeUndefined();
});
