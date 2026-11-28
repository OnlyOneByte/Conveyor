import { describe, expect, test } from "bun:test";
import {
  ASSETS_PLACEHOLDER,
  buildMarkdown,
  COMMENT_LIMIT,
  CommentTooLongError,
  postedLength,
  type Report,
} from "./comment.ts";
import type { Pair } from "./compare.ts";

const raw = `https://raw.githubusercontent.com/OnlyOneByte/Conveyor/${ASSETS_PLACEHOLDER}/pr-734`;
const browseUrl = `https://github.com/OnlyOneByte/Conveyor/tree/${ASSETS_PLACEHOLDER}/pr-734`;

const scene = (i: number, changed: boolean): Pair => ({
  file: `scene-${i}-1440.png`,
  scene: `scene-${i}`,
  width: 1440,
  kind: "png",
  before: true,
  after: true,
  diff: changed
    ? { changed: 0.1, touched: 0.2, maxChannel: 200 }
    : { changed: 0, touched: 0, maxChannel: 0 },
});

const scenes = (count: number, changed: (i: number) => boolean) =>
  Array.from({ length: count }, (_, i) => scene(i, changed(i)));

const report = (pairs: Pair[], over: Partial<Report> = {}): Report => ({
  pairs,
  beforeUrl: `${raw}/before`,
  afterUrl: `${raw}/after`,
  browseUrl,
  footer: "base `aaaaaaa` → merge `bbbbbbb` · every scene · [run](https://example.test/run)",
  ...over,
});

const counts = (md: string) => ({
  listed: md.match(/\[scene-\d+ · 1440px\]\(/g)?.length ?? 0,
  more: Number(md.match(/, and (\d+) more/)?.[1] ?? 0),
});

const imageRows = (md: string) => md.split("\n").filter((line) => line.startsWith("| **")).length;

describe("the visual comment fits in one GitHub comment", () => {
  test("300 changed scenes: as many as fit keep their images, and every other one is named", () => {
    const md = buildMarkdown(report(scenes(300, () => true)));
    expect(postedLength(md)).toBeLessThanOrEqual(COMMENT_LIMIT);
    const rows = imageRows(md);
    expect(rows).toBeGreaterThan(0);
    expect([counts(md).listed, counts(md).more]).toEqual([300 - rows, 0]);
    expect(md).toContain(`${300 - rows} more changed scenes, without images`);
  });

  test("when even the names don't all fit, it names what fits and counts the rest", () => {
    const md = buildMarkdown(
      report(
        scenes(300, () => true),
        { limit: 20_000 },
      ),
    );
    expect(postedLength(md)).toBeLessThanOrEqual(20_000);
    const { listed, more } = counts(md);
    expect(listed).toBeGreaterThan(0);
    expect(more).toBeGreaterThan(0);
    expect(imageRows(md) + listed + more).toBe(300);
  });

  test("300 unchanged scenes are named without images, and the changed ones keep theirs", () => {
    const md = buildMarkdown(report(scenes(300, (i) => i < 5)));
    expect(postedLength(md)).toBeLessThanOrEqual(COMMENT_LIMIT);
    expect(imageRows(md)).toBe(5);
    expect(md).toContain("<details><summary>295 unchanged</summary>");
    expect(md).toContain("scene-299 · 1440px");
    expect(md).toContain(`[pr-assets](${browseUrl})`);
    expect(md.match(/<img /g)?.length).toBe(10);
  });

  test("the limit counts the 40-character SHA that replaces the placeholder", () => {
    const md = buildMarkdown(report(scenes(3, () => true)));
    const placeholders = md.split(ASSETS_PLACEHOLDER).length - 1;
    expect(placeholders).toBeGreaterThan(0);
    expect(postedLength(md)).toBe(md.length + placeholders * (40 - ASSETS_PLACEHOLDER.length));
    const tight = buildMarkdown(
      report(
        scenes(3, () => true),
        { limit: postedLength(md) - 1 },
      ),
    );
    expect(imageRows(tight)).toBeLessThan(3);
  });

  test("a comment that still overflows with every scene named fails by name", () => {
    const notes = Array.from(
      { length: 2000 },
      (_, i) => `after · scene-${i}@1440: **failed**: ${"x".repeat(40)}`,
    );
    const run = () =>
      buildMarkdown(
        report(
          scenes(300, () => true),
          { notes },
        ),
      );
    expect(run).toThrow(CommentTooLongError);
    expect(run).toThrow(/^the visual comment is \d+ characters .* over the 65536-character limit/);
  });
});
