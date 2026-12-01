import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { afterClosing } from "../../test/helpers/close-app.ts";
import { ONE_FILE } from "./stl-check.js";
import { registerUploadRoutes } from "./uploads.js";

const dir = mkdtempSync(join(tmpdir(), "conveyor-api-upload-parts-"));
const maxBytes = 4096;
let app: FastifyInstance;
let base = "";

const uploaded = z.object({ uploadId: z.string(), filename: z.string(), bytes: z.number() });
const ASCII = "solid bin\nfacet normal 0 0 1\nendfacet\nendsolid bin\n";

beforeAll(async () => {
  app = Fastify();
  await app.register(multipart, { limits: { fileSize: maxBytes } });
  await registerUploadRoutes(app, { dir, maxBytes, idleMs: 30_000, deadlineMs: 600_000 });
  base = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterAll(async () => {
  await afterClosing(app, async () => {
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("POST /uploads with more than one part", () => {
  const formWith = (fields: [string, string][], fieldsFirst: boolean) => {
    const form = new FormData();
    const file = () => form.append("file", new Blob([ASCII]), "bin.stl");
    if (!fieldsFirst) file();
    for (const [name, value] of fields) form.append(name, value);
    if (fieldsFirst) file();
    return form;
  };

  test("refuses a text field ahead of the file with 413, before buffering it", async () => {
    const body = formWith([["note", "x".repeat(4096)]], true);
    const res = await fetch(`${base}/uploads`, { method: "POST", body });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: ONE_FILE });
    expect(readdirSync(dir).filter((f) => f.endsWith(".part"))).toEqual([]);
  });

  test("stores the first file and skips parts after it", async () => {
    const form = formWith([["note", "after"]], false);
    form.append("file", new Blob([ASCII]), "second.stl");
    const res = await fetch(`${base}/uploads`, { method: "POST", body: form });
    expect(res.status).toBe(201);
    expect(uploaded.parse(await res.json()).filename).toBe("bin.stl");
  });
  test("a multipart body with only a text field is refused as one file or nothing", async () => {
    const form = new FormData();
    form.append("note", "no file here");
    const res = await fetch(`${base}/uploads`, { method: "POST", body: form });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: ONE_FILE });
  });
});
