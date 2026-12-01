# Architecture (as built today)

Conveyor turns a parameter form into a running print: **generate → slice → transport**. This page maps the
system as it exists on `main`. It is not the rewrite plan; when the code changes, this page changes in the
same PR.

## Services

```mermaid
flowchart LR
  B[Browser PWA] -->|https| C[Caddy]
  C -->|page routes| W[web: SvelteKit]
  C -->|/api/*, prefix stripped| A[api: Fastify]
  A -->|insert jobs row, read row, tail job_events, cancel| D[(SQLite /data/conveyor.db)]
  K[worker: SQLite queue loop] -->|claim with a lease, write status and job_events, settle| D
  K --> F[/data/&lt;jobId&gt;/ artifacts/]
  K --> E[OpenSCAD, Orca or PrusaSlicer CLIs]
  K --> P[Printers: Moonraker, Elegoo]
```

| Service | Code | Role |
|---|---|---|
| `caddy` | `Caddyfile` | TLS (the PWA's service worker needs https) and path routing. API namespaces never share a prefix with a page route. |
| `web` | `packages/web` | SvelteKit 3 + Svelte 5 PWA on `adapter-node`, in Svelte 4 (non-runes) component syntax. Client-side procedural Three.js preview ([ADR 0002](adr/0002-dual-model-preview.md)). |
| `api` | `packages/api` | Fastify REST + WebSocket. Validates requests with zod, checks compatibility, inserts the `queued` `jobs` row, tails `job_events` for `/jobs/:id/ws`. Session auth (`CONVEYOR_PASSWORD`, `CONVEYOR_AUTH_SECRET`). |
| `worker` | `packages/worker` | Claims `jobs` rows from the SQLite queue. `WORKER_CONCURRENCY` (default 2) caps only jobs running an engine; one waiting at or on the printer doesn't count ([worker](modules/worker.md)). Runs the three stages through in-process plugin adapters ([ADR 0001](adr/0001-plugin-isolation.md)). G-code uploads stream from disk, so a transfer doesn't hold the file in memory. |

The `redis` Compose service under the `redis` profile is kept for one upgrade only: an install that ran the
retired Redis queue starts it once, so the worker can move that queue's jobs to SQLite on its first start
([self-hosting.md](self-hosting.md#upgrading-to-the-release-that-retires-the-redis-queue)).

### The job queue

The queue is the `jobs` table in SQLite. The api inserts a `queued` row, the worker claims it with a fenced
lease, live status goes to the row and to `job_events`, and the api polls `job_events` for `/jobs/:id/ws`. A
cancel sets `cancel_requested_at`, which the worker reads within 1 s. `CONVEYOR_QUEUE` accepts only `sqlite`
or nothing; `redis` stops the api and the worker at boot with a message that points to the upgrade steps.
The design is in [design/sqlite-queue.md](design/sqlite-queue.md), and the code as built in
[modules/worker.md](modules/worker.md).

## Packages

| Package | Depends on | Holds |
|---|---|---|
| `@conveyor/shared` | zod | Stage contracts, job and event types, registry, profiles, SQLite access (`bun:sqlite`) |
| `@conveyor/api` | shared, plugin registry | HTTP routes in `src/routes/` (`jobs-sqlite` with `job-common`; `generators`, `uploads`, `auth`, `catalog`, `printer-holds`) |
| `@conveyor/worker` | shared, plugin registry | SQLite queue loop, profile resolution, the one-time Redis import (`redis-import.ts`) |
| `@conveyor/web` | shared | Routes `/`, `/jobs`, `/jobs/:id`, `/printers`, `/settings`, `/settings/profiles/:id`; `/history` and `/monitor` redirect to `/jobs` and `/history/:jobId` to `/jobs/:id` (308); `/primitives` and `/primitives/track` are component sheets that answer 404 unless built with `VITE_CONVEYOR_PRIMITIVES=1` |
| `plugins/generators/*` | shared | `gridfinity` (OpenSCAD over the `scad/` submodule), `passthrough` (uploaded STL) |
| `plugins/slicers/*` | shared | `orca`, `prusa` (headless CLIs) |
| `plugins/registry/builtin` | every plugin | `buildRegistry`, the one list of bundled plugins the api and worker share |
| `plugins/transports/*` | shared | `moonraker` (Klipper HTTP), `elegoo` (SDCP over WebSocket) |
| `tools/visual` | standalone | Captures screenshots and GIFs of the stub-mode stack for UI PRs ([ADR 0003](adr/0003-visual-evidence.md)) |

Contracts are in [PLUGINS.md](PLUGINS.md).

## A job's trip

1. The PWA posts `{ generator: { id, params }, printerId, profileId }` to `POST /api/jobs`.
2. The api resolves the printer → transport and the profile → slicer, runs `validateJobRequest`,
   inserts a `queued` `jobs` row with its first `job_events` row, and answers `202 { jobId }`. The PWA opens
   `/api/jobs/:id/ws`, which Caddy hands to the api as `/jobs/:id/ws`; the api sends the row as a snapshot,
   then tails `job_events`.
3. The worker claims the row with a lease and writes `generating`, `slicing`, `transferring`, then printer
   progress, each to the row and as a `job_events` row. Artifacts land in `/data/<jobId>/` and pass between
   stages as path handles.
4. On a terminal state the worker settles the same row. `job_events` of a job settled more than 7 days ago are
   pruned; the `jobs` row stays as history.
5. `POST /api/jobs/:id/cancel` cancels (sets `cancel_requested_at` on a running job); `GET /api/jobs/:id/artifact/:kind` downloads the STL, the g-code or the engine log; `GET /api/metrics` serves Prometheus counts.

Full sequence with failure paths: [SEQUENCE.md](SEQUENCE.md).

## State and storage

| Store | Truth for |
|---|---|
| SQLite (`DB_PATH`) | Printers, profile edits, the queue (`jobs` rows), live status (`job_events`) and job history |
| `/data/<jobId>/` | `model.stl`, `model.gcode`, `engine.log` |
| `/profiles` (read-only) | Bundled slicer profile defaults, the reset target for edits |

Schema and rationale: [DATA-MODEL.md](DATA-MODEL.md).

## Runtime and build

- Bun runs TypeScript directly: no compile step, no `dist/`. `mise.toml` pins the toolchain.
- `CONVEYOR_ENGINE_STUB=1` replaces the engines with stubs so the pipeline runs without OpenSCAD or a slicer.
- Images: three Dockerfiles (`packages/{api,worker,web}/Dockerfile`). `release.yml` publishes multi-arch
  images to GHCR on `v*` tags. The worker image bakes in OpenSCAD and the slicers
  ([archive/M1-WORKER-ENGINES.md](archive/M1-WORKER-ENGINES.md)).

## Known gaps

The audit issues on GitHub (label `audit`) track where today's code falls short of [AGENTS.md](../AGENTS.md):
Svelte 4-style components instead of a decided UI stack, and thrown errors instead of `Result`.
