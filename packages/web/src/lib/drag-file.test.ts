import { describe, expect, test } from "bun:test";
import { dragKind, isStl } from "./drag-file.js";

const file = (type: string) => ({ kind: "file", type });

describe("a file dragged over Make", () => {
  test("reads as an STL when the browser gives it no type or an STL-like type", () => {
    expect(dragKind({ items: [file("")] })).toBe("stl");
    expect(dragKind({ items: [file("model/stl")] })).toBe("stl");
    expect(dragKind({ items: [file("application/octet-stream")] })).toBe("stl");
    expect(dragKind({ items: [file("image/png"), file("model/stl")] })).toBe("stl");
  });

  test("reads as wrong when every file has another type", () => {
    expect(dragKind({ items: [file("image/png")] })).toBe("wrong");
    expect(dragKind({ items: [file("text/plain"), file("application/pdf")] })).toBe("wrong");
  });

  test("is nothing when no file is being dragged", () => {
    expect(dragKind(null)).toBeNull();
    expect(dragKind({})).toBeNull();
    expect(dragKind({ items: [{ kind: "string", type: "text/plain" }] })).toBeNull();
  });

  test("checks the dropped file's name, whatever its case", () => {
    expect(isStl("bin.STL")).toBe(true);
    expect(isStl("notes.txt")).toBe(false);
  });
});
