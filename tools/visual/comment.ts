import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { CHANNEL_NOISE, isChanged, isSubtle, type Pair, pairUp, readNotes } from "./compare.ts";

export const MARKER = "<!-- conveyor-visual -->";
export const COMMENT_LIMIT = 65_536;
export const ASSETS_PLACEHOLDER = "__ASSETS_SHA__";
const SHA_LENGTH = 40;

export class CommentTooLongError extends Error {
  override name = "CommentTooLongError";
  constructor(
    readonly length: number,
    readonly limit: number,
  ) {
    super(
      `the visual comment is ${length} characters even with every scene listed by name only, over the ${limit}-character limit for a GitHub comment`,
    );
  }
}

export function postedLength(markdown: string): number {
  return markdown.replaceAll(ASSETS_PLACEHOLDER, "x".repeat(SHA_LENGTH)).length;
}

const hex = (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`;

export const fileUrl = (base: string, file: string) =>
  `${base}/${encodeURIComponent(file).replace(/[()!'*]/g, hex)}`;

function cell(present: boolean, url: string, width: number): string {
  if (!present) return "_none_";
  const shown = width >= 1000 ? 420 : 200;
  const href = escapeHtml(url);
  return `<a href="${href}"><img src="${href}" width="${shown}"></a>`;
}

const size = (p: Pair) =>
  p.diff ? [p.diff.changed, p.diff.touched, p.diff.maxChannel] : [2, 2, 256];

export const biggestFirst = (pairs: Pair[]): Pair[] =>
  pairs.toSorted((a, b) => {
    const [x, y] = [size(a), size(b)];
    return (y[0] ?? 0) - (x[0] ?? 0) || (y[1] ?? 0) - (x[1] ?? 0) || (y[2] ?? 0) - (x[2] ?? 0);
  });

function percent(share: number): string {
  if (share > 0 && share < 0.0001) return "<0.01%";
  return `${(share * 100).toFixed(share < 0.01 ? 2 : 1)}%`;
}

function deltas(p: Pair): string {
  if (!p.before) return "new | new | new";
  if (!p.after) return "removed | removed | removed";
  if (!p.diff) return "— | — | —";
  return `${percent(p.diff.changed)} | ${percent(p.diff.touched)} | ${p.diff.maxChannel}/255`;
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "|": "&#124;",
};

export const escapeHtml = (text: string) => text.replace(/[&<>"|]/g, (c) => ESCAPES[c] ?? c);

const label = (p: Pair) =>
  `${escapeHtml(p.scene)} · ${p.width}px${p.kind === "gif" ? " · gif" : ""}`;

function table(pairs: Pair[], beforeUrl: string, afterUrl: string): string {
  const rows = pairs.map(
    (p) =>
      `| **${escapeHtml(p.scene)}** · ${p.width}px${p.kind === "gif" ? " · gif" : ""} | ${cell(p.before, fileUrl(beforeUrl, p.file), p.width)} | ${cell(p.after, fileUrl(afterUrl, p.file), p.width)} | ${deltas(p)} |`,
  );
  return [
    `| Scene | Before | After | Δ pixels (> ${CHANNEL_NOISE}/255) | Any Δ | Largest Δ |`,
    "|---|---|---|---|---|---|",
    ...rows,
  ].join("\n");
}

function linked(pairs: Pair[], beforeUrl: string, afterUrl: string): string {
  return pairs
    .map((p) => `[${label(p)}](${fileUrl(p.after ? afterUrl : beforeUrl, p.file)})`)
    .join(", ");
}

export interface Report {
  pairs: Pair[];
  beforeUrl: string;
  afterUrl: string;
  browseUrl?: string;
  notes?: string[];
  title?: string;
  footer?: string;
  limit?: number;
}

interface Shape {
  imaged: number;
  links: boolean;
  unchangedNames: boolean;
}

const captures = (browseUrl?: string) =>
  browseUrl ? ` Every capture is in [pr-assets](${browseUrl}).` : "";

function changedPart(changed: Pair[], shape: Shape, report: Report): string[] {
  const parts = [table(changed.slice(0, shape.imaged), report.beforeUrl, report.afterUrl)];
  const rest = changed.slice(shape.imaged);
  if (rest.length === 0) return parts;
  const names = shape.links
    ? linked(rest, report.beforeUrl, report.afterUrl)
    : rest.map(label).join(", ");
  parts.push(
    `${rest.length} more changed scenes, without images to keep this comment under GitHub's size limit: ${names}.${captures(report.browseUrl)}`,
  );
  return parts;
}

function unchangedPart(same: Pair[], shape: Shape, browseUrl?: string): string {
  const where = captures(browseUrl);
  if (!shape.unchangedNames) return `${same.length} scenes are unchanged.${where}`;
  const body = [same.map(label).join(", "), where.trim()].filter(Boolean).join("\n\n");
  return `<details><summary>${same.length} unchanged</summary>\n\n${body}\n\n</details>`;
}

function compose(report: Report, shape: Shape): string {
  const { pairs, notes = [], title, footer } = report;
  const changed = biggestFirst(pairs.filter(isChanged));
  const same = pairs.filter((p) => !isChanged(p));
  const subtle = changed.filter(isSubtle);
  const parts = [MARKER, `### ${title ?? "Visual changes"}`];
  if (notes.length > 0)
    parts.push(["> [!WARNING]", ...notes.map((n) => `> - ${escapeHtml(n)}`)].join("\n"));
  if (pairs.length === 0) parts.push("No screenshots were captured.");
  else if (changed.length === 0) parts.push("No visible changes in any scene.");
  else parts.push(...changedPart(changed, shape, report));
  if (subtle.length > 0) {
    parts.push(
      `${subtle.length} of these changed faintly: no pixel moved by more than ${CHANNEL_NOISE}/255, but some moved (shading, tone mapping, a theme colour). Compare them pixel by pixel; side by side they look the same.`,
    );
  }
  if (same.length > 0) parts.push(unchangedPart(same, shape, report.browseUrl));
  if (footer) parts.push(footer);
  return `${parts.join("\n\n")}\n`;
}

function largest(count: number, fits: (n: number) => boolean): number | undefined {
  for (let n = count; n >= 0; n--) if (fits(n)) return n;
  return undefined;
}

export function buildMarkdown(report: Report): string {
  const limit = report.limit ?? COMMENT_LIMIT;
  const total = report.pairs.filter(isChanged).length;
  const fits = (shape: Shape) => postedLength(compose(report, shape)) <= limit;
  for (const unchangedNames of [true, false]) {
    const full = { imaged: total, links: true, unchangedNames };
    if (fits(full)) return compose(report, full);
  }
  for (const links of [true, false]) {
    const imaged = largest(total, (n) => fits({ imaged: n, links, unchangedNames: false }));
    if (imaged !== undefined) return compose(report, { imaged, links, unchangedNames: false });
  }
  const bare = compose(report, { imaged: 0, links: false, unchangedNames: false });
  throw new CommentTooLongError(postedLength(bare), limit);
}

const USAGE =
  "usage: bun comment.ts --before <dir> --after <dir> [--before-url <url>] [--after-url <url>] [--browse-url <url>] [--title <text>] [--footer <text>] [--out <file>]";

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      before: { type: "string" },
      after: { type: "string" },
      "before-url": { type: "string" },
      "after-url": { type: "string" },
      "browse-url": { type: "string" },
      title: { type: "string" },
      footer: { type: "string" },
      out: { type: "string" },
    },
  });
  if (!values.before || !values.after) {
    console.error(USAGE);
    process.exit(2);
  }
  const beforeDir = resolve(values.before);
  const afterDir = resolve(values.after);
  try {
    const markdown = buildMarkdown({
      pairs: pairUp(beforeDir, afterDir),
      beforeUrl: values["before-url"] ?? beforeDir,
      afterUrl: values["after-url"] ?? afterDir,
      browseUrl: values["browse-url"],
      notes: [...readNotes(beforeDir, "before"), ...readNotes(afterDir, "after")],
      title: values.title,
      footer: values.footer,
    });
    if (values.out) await Bun.write(values.out, markdown);
    else process.stdout.write(markdown);
  } catch (err) {
    if (!(err instanceof CommentTooLongError)) throw err;
    console.error(`${err.name}: ${err.message}`);
    process.exit(1);
  }
}
