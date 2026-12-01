import type { FastifyInstance } from "fastify";

function statusOf(error: unknown): number {
  if (typeof error !== "object" || error === null || !("statusCode" in error)) return 500;
  return typeof error.statusCode === "number" ? error.statusCode : 500;
}

export function registerErrorReplies(app: FastifyInstance): void {
  app.setErrorHandler((error, req, reply) => {
    if (statusOf(error) < 500) return reply.send(error);
    req.log.error({ err: error }, "request failed");
    return reply.code(500).send({ error: "internal error" });
  });
}
