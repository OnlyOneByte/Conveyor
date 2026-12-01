import { PrintNotStartedError, type StageCtx, StageError } from "@conveyor/shared";
import { multipartFileUpload, refuseRedirect, uploadSignal } from "@conveyor/shared/node";
import { z } from "zod";
import { printerEndpoint } from "./socket.js";

export const REPLY_READ_MS = 5_000;

export type ReplyBound = (giveUp: () => void) => () => void;

export const afterMs =
  (ms: number): ReplyBound =>
  (giveUp) => {
    const timer = setTimeout(giveUp, ms);
    return () => clearTimeout(timer);
  };

const UploadReply = z.object({
  success: z.boolean().optional().catch(undefined),
  code: z.union([z.string(), z.number()]).optional().catch(undefined),
  messages: z
    .array(z.object({ message: z.string() }).partial().catch({}))
    .nullable()
    .optional()
    .catch(undefined),
});

export function uploadRefusal(body: unknown): string | undefined {
  const reply = UploadReply.safeParse(body);
  if (!reply.success) return undefined;
  const { success, code, messages } = reply.data;
  const refused = success !== undefined ? !success : code !== undefined && Number(code) !== 0;
  if (!refused) return undefined;
  const said = (messages ?? []).flatMap((m) => (m.message ? [m.message] : [])).join("; ");
  return `elegoo upload refused by the printer${code === undefined ? "" : ` (code ${code})`}${said ? `: ${said}` : ""}`;
}

export async function uploadGcode(
  address: string,
  path: string,
  filename: string,
  ctx: StageCtx,
  replyBound: ReplyBound = afterMs(REPLY_READ_MS),
): Promise<void> {
  const upload = multipartFileUpload({ field: "File", path, filename }, (sent, total) =>
    ctx.reportUpload?.(sent, total),
  );
  const url = `http://${printerEndpoint(address)}/uploadFile/upload`;
  const replyRead = new AbortController();
  const signal = AbortSignal.any([uploadSignal(ctx.signal), replyRead.signal]);
  const init: RequestInit = {
    method: "POST",
    body: upload.body,
    headers: upload.headers,
    redirect: "manual",
    signal,
  };
  const res = await fetch(url, init).catch((e) => {
    const reason = `elegoo upload failed: ${e instanceof Error ? e.message : String(e)}`;
    throw ctx.signal.aborted
      ? new PrintNotStartedError(reason)
      : new StageError("transport", reason);
  });
  refuseRedirect(res, "elegoo upload");
  if (!res.ok)
    throw new StageError(
      "transport",
      `elegoo upload failed: ${res.status} (confirm route — see VERIFY note)`,
    );
  const gaveUp = new Promise<undefined>((resolve) =>
    replyRead.signal.addEventListener("abort", () => resolve(undefined), { once: true }),
  );
  const stopBound = replyBound(() => replyRead.abort());
  const reply = await Promise.race([res.json().catch(() => undefined), gaveUp]);
  stopBound();
  const refusal = uploadRefusal(reply);
  if (refusal) throw new PrintNotStartedError(refusal);
}
