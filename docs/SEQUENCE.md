# Conveyor — Job Sequence

How one job travels `Generate → Slice → Transport`, and how live status flows back to the PWA.

The queue is the `jobs` table in SQLite: the api writes the row, the worker claims it with a lease, and live
status reaches the PWA through the api's tail of `job_events`. See [architecture.md](architecture.md#the-job-queue).

## Participants

- **PWA** — SvelteKit client on the user's phone/browser.
- **API** — REST + WebSocket front door (Fastify).
- **SQLite** — the `jobs` table (queue, live state, history) and the `job_events` log, in `/data/conveyor.db`.
- **Worker** — claims jobs, drives the three stages.
- **Generator / Slicer / Transport** — in-process plugin adapters (see `adr/0001-plugin-isolation.md`).
- **Engine** — the external tool each adapter wraps (OpenSCAD, Orca CLI, Moonraker HTTP).
- **Printer** — the physical device.

## Happy path

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant PWA
    participant API
    participant D as SQLite (jobs, job_events)
    participant W as Worker
    participant G as Generator (OpenSCAD)
    participant S as Slicer (Orca+xvfb)
    participant T as Transport (Moonraker)
    participant P as Printer

    Note over PWA: Live preview is 100% client-side —<br/>procedural Three.js, no server round-trip
    U->>PWA: tweak params (grid, height, dividers…)
    PWA-->>PWA: rebuild preview geometry (sub-ms)

    U->>PWA: Print
    PWA->>API: POST /api/jobs {generator,params,printerId,profileId}
    API->>API: resolve pair → {transport,slicer,profile,printer}
    API->>API: validateJob() capability check
    API->>D: INSERT jobs row (queued) + first job_events row
    API-->>PWA: 202 {jobId}
    PWA->>API: WS subscribe /api/jobs/{jobId}/ws
    API->>D: read the row and MAX(seq) in one read transaction
    API-->>PWA: snapshot
    Note over API,D: API polls job_events after that seq<br/>(250 ms, backing off to 1 s) → WS frames

    W->>D: claim the oldest claimable row: state=generating, lease (owner, token, until)
    Note over W,D: every worker write is fenced on the lease;<br/>the lease is renewed every 10 s
    D-->>API-->>PWA: generating
    W->>G: generate(params)
    G->>G: openscad -o model.stl -D '…'
    G-->>W: ModelArtifact (/data/{jobId}/model.stl)

    W->>D: state=slicing + job_events row
    D-->>API-->>PWA: slicing
    W->>S: slice(model, profileRef)
    S->>S: xvfb-run -a orca-slicer --slice 0 --outputdir … (plate_1.gcode → model.gcode)
    S-->>W: GcodeArtifact (/data/{jobId}/model.gcode)
    Note over PWA: optional: swap EXACT stl into viewport

    W->>D: take the printer slot (state=transferring) + submit intent
    Note over W,D: while the printer is busy or held the job waits in slicing:<br/>"sliced; waiting for the printer"
    D-->>API-->>PWA: transferring
    W->>T: submit(gcode, printerTarget)
    T->>P: upload gcode + start
    T-->>W: reportUpload(bytesSent, bytesTotal), at most 4 a second
    W->>D: state=transferring, bytesSent, bytesTotal (coalesced, at most once a second)
    T-->>W: PrintHandle
    W->>D: submit marker + print handle

    W->>T: status(handle)
    loop until terminal
        P-->>T: progress
        T-->>W: PrintStatus{printing, progress, print?}
        W->>D: state=printing, progress, print? + job_events row
        D-->>API-->>PWA: printing 0.0 → 1.0
    end
    W->>D: settle the row: state=done, lease cleared
    D-->>API-->>PWA: done ✅
```

## Failure / cancel

```mermaid
sequenceDiagram
    autonumber
    participant PWA
    participant API
    participant D as SQLite (jobs, job_events)
    participant W as Worker
    participant X as Stage plugin

    rect rgb(245,225,225)
    Note over W,X: Any stage throws
    W->>X: generate / slice / submit
    X-->>W: throw StageError(stage, reason)
    W->>W: remove /data/{jobId} except engine.log
    W->>D: settle the row: state=failed {stage,reason} + job_events row
    D-->>API-->>PWA: failed ❌ (which stage + why)
    end

    rect rgb(225,235,245)
    Note over PWA,W: User cancels
    PWA->>API: POST /api/jobs/{id}/cancel
    alt no row
        API-->>PWA: 404 unknown job
    else already done / failed / canceled
        API-->>PWA: 200 {state} (no-op, terminal states are final)
    else job queued
        API->>D: one immediate transaction: state=canceled, cancel_requested_at + job_events row
        API-->>PWA: 200 {state: canceled}
    else job running
        API->>D: SET cancel_requested_at
        API-->>PWA: 202 {state: canceling}
        W->>D: run timer reads cancel_requested_at (every 1 s), and stage checkpoints
        W->>X: abort signal (kills engines, aborts upload and status polling)
        W->>X: transport.cancel(handle) when the job reached the transport stage
        W->>D: settle the row: state=canceled + job_events row
    end
    D-->>API-->>PWA: canceled
    end
```

### Cancel rules

- The cancel flag is the `cancel_requested_at` column on the job's row, so it lasts as long as the row. The worker's run timer reads it every second from claim to settle, and the stage checkpoints read it too (between stages, right after `submit()`, while printing). A queued job is canceled in the same immediate transaction the claim takes, so a job is either claimed or canceled, never both.
- Completion wins. If the printer reports `done` before the cancel is processed, the job settles `done` and no stop is sent to the idle printer.
- Unknown ids return 404. Cancelling twice returns the same answer and does nothing more.
- If the printer refuses, times out or drops the stop request without acknowledging it, the job settles as `failed` with a reason that says the stop was not confirmed. That includes a cancel that interrupted `submit()`, because the start command may already have reached the printer. It is never recorded as `canceled` while the printer may still be printing, and the printer is held until an operator releases it.
- A print cancelled on the printer itself settles as `canceled`.
- A status stream that ends without `done`, `failed` or `canceled` settles `failed` with `connection lost before completion`. A dropped connection never looks like a finished print.
- A cancel that lands during the upload stops the transport before it sends the start command. The transport throws `PrintNotStartedError`, no stop is sent, and the job settles `canceled`.
- A `printing` event may carry `print: { layer?, layers?, secondsLeft? }`, copied from the transport's `PrintStatus.print`. Each field is there only when the printer reported it; nothing is estimated in the worker. The browser derives the finish time from the event's `at` plus `secondsLeft`. Other states never carry `print`. `parseStatusEvent` refuses an event whose `print` has a negative or fractional `layer`, a `layers` below 1, or a negative `secondsLeft`.
- Every status write is a guarded `UPDATE` that refuses to change a `done`, `failed` or `canceled` row, and appends its `job_events` row only when the update took effect. A late progress event or a racing writer cannot reopen a finished job.

## Notes

- **State is the contract.** Every transition (`queued → generating → slicing → transferring → printing → done|failed|canceled`) is one `job_events` row holding the `JobStatusEvent` the API forwards verbatim to the WS. A job waiting for a busy or held printer after slicing stays in `slicing` with "sliced; waiting for the printer"; a held printer's queued jobs stay `queued`. The PWA is a pure projection of job state — refresh-safe and reconnect-safe (it re-fetches `GET /api/jobs/{id}`, the row, on reconnect).
- **Artifacts live on the shared `/data` volume.** Stages pass `Artifact{path,format}` handles, not bytes, so nothing large crosses a process boundary.
- **Secrets never reach the client.** Printer API keys live in `PrinterTarget.secrets`, resolved server-side from the printer row; the PWA only ever knows a `printerId`, and reads of the catalog strip secrets to a `hasSecrets` flag.
- **Capability check is pre-flight.** `validateJob()` runs in the API before the row is inserted, so an incompatible generator/slicer/transport combo fails fast with a 4xx instead of dying mid-pipeline.
