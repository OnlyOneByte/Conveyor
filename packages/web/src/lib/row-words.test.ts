import { expect, test } from "bun:test";
import { at, entry } from "../../test/helpers/belt-ends";
import { NOTE_CHARS, rowWords } from "./row-words";

test("a row's note is in plain words, and a blank or missing note is left out", () => {
  const noted = entry("n", "done", at(9), { notes: "  work dir not removed: /data/jobs/n  " });
  expect(rowWords(noted).note).toBe("This job's working files weren't cleaned up.");
  expect(rowWords(entry("m", "failed", at(9), { notes: "   " })).note).toBeUndefined();
  expect(rowWords(entry("o", "canceled", at(9))).note).toBeUndefined();
  const long = rowWords(entry("l", "failed", at(9), { notes: "x ".repeat(1500) })).note;
  expect([long?.length, long?.endsWith("…")]).toEqual([NOTE_CHARS, true]);
});

test("only a failed row with an error says why", () => {
  const error = { stage: "transport", reason: "printer is busy" };
  expect(rowWords(entry("f", "failed", at(9), { error })).why).toStartWith("The printer is busy");
  expect(rowWords(entry("c", "canceled", at(9), { error })).why).toBeUndefined();
  expect(rowWords(entry("e", "failed", at(9))).why).toBeUndefined();
});
