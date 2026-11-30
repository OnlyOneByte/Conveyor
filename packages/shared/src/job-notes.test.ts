import { expect, test } from "bun:test";
import { joinNotes, note, notesText, noteText, storedNotes } from "./job-notes.ts";

const busy = noteText(note("profileNotRemoved", "EBUSY"));
const unread = noteText(note("filamentNotRead", "no such file"));

test("joins note texts in order, skipping missing ones", () => {
  expect<string | undefined>(joinNotes(undefined, busy, undefined, unread)).toBe(
    `${busy}; ${unread}`,
  );
  expect<string | undefined>(joinNotes(undefined, undefined)).toBeUndefined();
});

test("keeps one copy of a note two attempts both wrote", () => {
  const first = notesText([
    note("profileNotRemoved", "EBUSY"),
    note("filamentNotRead", "no such file"),
  ]);
  expect<string | undefined>(
    joinNotes(first, notesText([note("filamentNotRead", "no such file")])),
  ).toBe(`${busy}; ${unread}`);
});

test("reads stored notes back, an empty column as none", () => {
  expect(storedNotes(busy)).toBe(busy);
  expect(storedNotes("")).toBeUndefined();
  expect(storedNotes(null)).toBeUndefined();
});
