import { queueMode, retentionDays } from "@conveyor/shared";
import { dbListPrinters, openDb } from "@conveyor/shared/db";
import { allowList, loopbackPrinters } from "@conveyor/shared/node";
import { type UploadSettings, uploadSettings } from "@conveyor/shared/uploads";
import multipart from "@fastify/multipart";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { type AllowedHosts, allowedHosts } from "./allowed-hosts.js";
import { registerErrorReplies } from "./error-replies.js";
import { registerOriginGuard } from "./origin.js";
import { PUBLIC_ROUTE, registerAuthGuard, registerAuthRoutes } from "./routes/auth.js";
import { registerCatalogRoutes } from "./routes/catalog.js";
import { registerGeneratorRoutes } from "./routes/generators.js";
import { redisPing, registerHealthRoutes } from "./routes/health.js";
import { registerMetricsRoutes } from "./routes/metrics.js";
import { registerPrinterHoldRoutes } from "./routes/printer-holds.js";
import { uploadLimits } from "./routes/stl-check.js";
import { registerUploadRoutes } from "./routes/uploads.js";
import { frameworkErrors, registerSecurityHeaders } from "./security-headers.js";
import { closeOnSignals, closeSocketsRestarting } from "./shutdown.js";
import { parseTrustedProxies } from "./trusted-proxies.js";

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.CONVEYOR_HOST ?? "127.0.0.1";

let queue: string;
let trustProxy: string[] | false;
let uploads: UploadSettings;
let hosts: AllowedHosts;
try {
  uploads = uploadSettings(process.env);
  hosts = allowedHosts(process.env);
  queue = queueMode(process.env);
  trustProxy = parseTrustedProxies(process.env.CONVEYOR_TRUSTED_PROXIES);
  allowList(process.env);
  retentionDays(process.env);
  openDb();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

const app = Fastify({ logger: true, trustProxy, frameworkErrors });
await app.register(websocket, { preClose: closeSocketsRestarting });
closeOnSignals(app, { source: process, exit: (code) => process.exit(code) });
await app.register(multipart, { limits: uploadLimits(uploads.maxBytes) });
registerSecurityHeaders(app);
registerErrorReplies(app);

app.get("/health", PUBLIC_ROUTE, async () => ({ ok: true }));

registerOriginGuard(app, hosts);
registerAuthGuard(app);
await registerAuthRoutes(app);

registerHealthRoutes(app, redisPing(queue), undefined, uploads.dir);

await registerGeneratorRoutes(app);
await registerUploadRoutes(app, uploads);
const { registerJobRoutes, countLiveJobs, liveJobCounts } = await import(
  queue === "sqlite" ? "./routes/jobs-sqlite.js" : "./routes/jobs.js"
);
await registerCatalogRoutes(app, countLiveJobs);
await registerPrinterHoldRoutes(app);
await registerJobRoutes(app);
registerMetricsRoutes(app, liveJobCounts);
app.log.info(`conveyor api queue: ${queue}`);
const onLoopback = loopbackPrinters(dbListPrinters(openDb()));
if (onLoopback.length)
  app.log.info(`printers on this host's loopback address: ${onLoopback.join(", ")}`);

await app.listen({ host: HOST, port: PORT });
app.log.info(`conveyor api listening on :${PORT}`);
