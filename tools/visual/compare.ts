import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { messageOf } from "./errors.ts";

export const CHANNEL_NOISE = 16;

export interface PixelDiff {
  changed: number;
  touched: number;
  maxChannel: number;
}

export interface Pair {
  file: string;
  scene: string;
  width: number;
  kind: "png" | "gif";
  before: boolean;
  after: boolean;
  diff?: PixelDiff;
}

const NAME = /^(.+)-(\d+)\.(png|gif)$/;

const RESIZED: PixelDiff = { changed: 1, touched: 1, maxChannel: 255 };

function listMedia(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((f) => NAME.test(f)) : [];
}

export function pixelDiff(a: Buffer, b: Buffer): PixelDiff {
  const x = PNG.sync.read(a);
  const y = PNG.sync.read(b);
  if (x.width !== y.width || x.height !== y.height) return RESIZED;
  let changed = 0;
  let touched = 0;
  let maxChannel = 0;
  for (let i = 0; i < x.data.length; i += 4) {
    const largest = Math.max(
      Math.abs(x.data[i] - y.data[i]),
      Math.abs(x.data[i + 1] - y.data[i + 1]),
      Math.abs(x.data[i + 2] - y.data[i + 2]),
    );
    if (largest > 0) touched++;
    if (largest > CHANNEL_NOISE) changed++;
    maxChannel = Math.max(maxChannel, largest);
  }
  const pixels = x.width * x.height;
  return { changed: changed / pixels, touched: touched / pixels, maxChannel };
}

function parseName(file: string): Pick<Pair, "file" | "scene" | "width" | "kind"> | undefined {
  const match = NAME.exec(file);
  if (!match) return undefined;
  const [, scene, width, kind] = match;
  if (kind !== "png" && kind !== "gif") return undefined;
  return { file, scene, width: Number(width), kind };
}

export function pairUp(beforeDir: string, afterDir: string): Pair[] {
  const before = new Set(listMedia(beforeDir));
  const after = new Set(listMedia(afterDir));
  const pairs = [...new Set([...before, ...after])].flatMap((file): Pair[] => {
    const name = parseName(file);
    if (!name) return [];
    const pair: Pair = { ...name, before: before.has(file), after: after.has(file) };
    if (pair.kind === "png" && pair.before && pair.after) {
      pair.diff = pixelDiff(
        readFileSync(join(beforeDir, file)),
        readFileSync(join(afterDir, file)),
      );
    }
    return [pair];
  });
  for (const gif of pairs.filter((p) => p.kind === "gif" && p.before && p.after)) {
    gif.diff = pairs.find(
      (p) => p.kind === "png" && p.scene === gif.scene && p.width === gif.width,
    )?.diff;
  }
  return pairs.sort(
    (a, b) => b.width - a.width || a.scene.localeCompare(b.scene) || a.kind.localeCompare(b.kind),
  );
}

export function isSubtle(p: Pair): boolean {
  return (
    p.before &&
    p.after &&
    p.diff !== undefined &&
    p.diff.touched > 0 &&
    p.diff.maxChannel <= CHANNEL_NOISE
  );
}

export function isChanged(p: Pair): boolean {
  if (!p.before || !p.after || !p.diff) return true;
  return p.diff.touched > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function manifestNotes(manifest: unknown, side: string): string[] {
  if (!isRecord(manifest)) return [`${side}: manifest.json is not an object`];
  const notes = strings(manifest.warnings).map((w) => `${side}: ${w}`);
  const results = Array.isArray(manifest.results) ? manifest.results.filter(isRecord) : [];
  for (const r of results) {
    const where = `${side} · ${String(r.scene)}@${String(r.width)}`;
    for (const w of strings(r.warnings)) notes.push(`${where}: ${w}`);
    if (typeof r.error === "string") notes.push(`${where}: **failed**: ${r.error}`);
  }
  return notes;
}

export function readNotes(dir: string, side: string): string[] {
  const path = join(dir, "manifest.json");
  if (!existsSync(path)) return [`${side}: no manifest.json (capture did not finish)`];
  try {
    return manifestNotes(JSON.parse(readFileSync(path, "utf8")), side);
  } catch (err) {
    return [`${side}: manifest.json unreadable: ${messageOf(err)}`];
  }
}
