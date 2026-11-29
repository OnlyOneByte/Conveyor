import { describe, expect, test } from "bun:test";
import {
  ASSETS_PLACEHOLDER,
  buildMarkdown,
  COMMENT_LIMIT,
  CommentTooLongError,
  escapeHtml,
  fileUrl,
  postedLength,
  type Report,
} from "./comment.ts";
import type { Pair } from "./compare.ts";

const raw = `https://raw.githubusercontent.com/OnlyOneByte/Conveyor/${ASSETS_PLACEHOLDER}/pr-734`;
const browseUrl = `https://github.com/OnlyOneByte/Conveyor/tree/${ASSETS_PLACEHOLDER}/pr-734`;
const browseLine = `Every capture is in [pr-assets](${browseUrl}).`;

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

const allChanged = (count: number, over: Partial<Report> = {}) =>
  buildMarkdown(
    report(
      scenes(count, () => true),
      over,
    ),
  );

const imageRows = (md: string) => md.split("\n").filter((line) => line.startsWith("| **")).length;

const linkedNames = (md: string) => md.match(/\[scene-\d+ · 1440px\]\(/g)?.length ?? 0;

const unnamed = (md: string, count: number) =>
  Array.from({ length: count }, (_, i) => i).filter(
    (i) => !new RegExp(`\\bscene-${i}(\\*\\*)? · 1440px`).test(md),
  );

describe("the visual comment fits in one GitHub comment", () => {
  test("300 changed scenes: as many as fit keep their images, and every other one is linked", () => {
    const md = allChanged(300);
    expect(postedLength(md)).toBeLessThanOrEqual(COMMENT_LIMIT);
    const rows = imageRows(md);
    expect(rows).toBeGreaterThan(0);
    expect(linkedNames(md)).toBe(300 - rows);
    expect(md).toContain(`${300 - rows} more changed scenes, without images`);
    expect(md).toContain(browseLine);
  });

  test("388 changed scenes with long file names are all named, with the browse link", () => {
    const long = scenes(388, () => true).map((p, i) => ({
      ...p,
      file: `scene-${i}-with-a-long-descriptive-name-${"x".repeat(40)}-1440.png`,
    }));
    const md = buildMarkdown(report(long));
    expect(postedLength(md)).toBeLessThanOrEqual(COMMENT_LIMIT);
    expect(unnamed(md, 388)).toEqual([]);
    expect(md).toContain(browseLine);
    expect(md).not.toMatch(/and \d+ more/);
  });

  test("when the links don't fit, every scene past the images is named in plain text", () => {
    const md = allChanged(300, { limit: 12_000 });
    expect(postedLength(md)).toBeLessThanOrEqual(12_000);
    expect(linkedNames(md)).toBe(0);
    expect(unnamed(md, 300)).toEqual([]);
    expect(md).toContain(browseLine);
  });

  test("when even the plain names don't fit, it fails by name", () => {
    expect(() => allChanged(300, { limit: 4_000 })).toThrow(CommentTooLongError);
  });

  test("300 unchanged scenes are named without images, and the changed ones keep theirs", () => {
    const md = buildMarkdown(report(scenes(300, (i) => i < 5)));
    expect(postedLength(md)).toBeLessThanOrEqual(COMMENT_LIMIT);
    expect(imageRows(md)).toBe(5);
    expect(md).toContain("<details><summary>295 unchanged</summary>");
    expect(md).toContain("scene-299 · 1440px");
    expect(md).toContain(browseLine);
    expect(md.match(/<img /g)?.length).toBe(10);
  });

  test("the limit counts the 40-character SHA that replaces the placeholder", () => {
    const md = allChanged(3);
    const placeholders = md.split(ASSETS_PLACEHOLDER).length - 1;
    expect(placeholders).toBeGreaterThan(0);
    expect(postedLength(md)).toBe(md.length + placeholders * (40 - ASSETS_PLACEHOLDER.length));
    expect(imageRows(allChanged(3, { limit: postedLength(md) - 1 }))).toBeLessThan(3);
  });

  test("a comment that still overflows with every scene named fails by name", () => {
    const notes = Array.from(
      { length: 2000 },
      (_, i) => `after · scene-${i}@1440: **failed**: ${"x".repeat(40)}`,
    );
    const run = () => allChanged(300, { notes });
    expect(run).toThrow(CommentTooLongError);
    expect(run).toThrow(/^the visual comment is \d+ characters .* over the 65536-character limit/);
  });

  test("scene names and notes are escaped, so they can't inject HTML or break a table row", () => {
    const pairs = [{ ...scene(0, true), scene: '<img src=x onerror="a|b">&' }];
    const notes = ["after · <script>alert(1)</script>: **failed**"];
    const md = buildMarkdown(report(pairs, { notes }));
    expect(md).not.toContain("<script>");
    expect(md).not.toContain("<img src=x");
    expect(md).toContain("&lt;img src=x onerror=&quot;a&#124;b&quot;&gt;&amp;");
    expect(md).toContain("> - after · &lt;script&gt;alert(1)&lt;/script&gt;: **failed**");
    expect(escapeHtml("a & b")).toBe("a &amp; b");
  });

  test("image slots go to the biggest changes first", () => {
    const pairs = scenes(300, () => true).map((p, i) => ({
      ...p,
      diff: { changed: (i % 100) / 1000, touched: 0.5, maxChannel: 200 },
    }));
    const md = buildMarkdown(report(pairs));
    const rows = md.split("\n").filter((line) => line.startsWith("| **"));
    const shown = rows.map((row) => Number(row.match(/\*\*scene-(\d+)\*\*/)?.[1]));
    const share = (i: number) => (i % 100) / 1000;
    const smallestShown = Math.min(...shown.map(share));
    const unshown = pairs.map((_, i) => i).filter((i) => !shown.includes(i));
    expect(rows.length).toBeGreaterThan(0);
    expect(unshown.length).toBeGreaterThan(0);
    expect(Math.max(...unshown.map(share))).toBeLessThanOrEqual(smallestShown);
  });

  test("image URLs are encoded and escaped, so an odd file name can't break the markup", () => {
    const odd = { ...scene(0, true), file: 'a "b" (c) <d>&e-1440.png' };
    const md = buildMarkdown(report([odd]));
    expect(fileUrl("https://x", odd.file)).toBe(
      "https://x/a%20%22b%22%20%28c%29%20%3Cd%3E%26e-1440.png",
    );
    expect(md).toContain(`<img src="${raw}/after/a%20%22b%22%20%28c%29%20%3Cd%3E%26e-1440.png"`);
    expect(md).not.toContain('a "b"');
    const linked = buildMarkdown(report([odd, ...scenes(300, () => true)]));
    expect(linked).not.toMatch(/\]\([^)]* /);
    const query = buildMarkdown(report([scene(0, true)], { afterUrl: 'https://x/a?b=1&c="2"' }));
    expect(query).toContain('<img src="https://x/a?b=1&amp;c=&quot;2&quot;/scene-0-1440.png"');
  });
});
