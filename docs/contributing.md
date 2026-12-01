# Contributing

The rules are in [AGENTS.md](../AGENTS.md). This page is the how: setup, local checks and the PR flow.

## Setup

```bash
mise install                 # pins bun and Node from mise.toml
git submodule update --init  # scad/ (gridfinity-rebuilt-openscad)
bun install
```

Run the whole stack with `docker compose up --build`. To run without engines (no OpenSCAD or slicer), use
stub mode. The default SQLite queue needs no Redis. Set the variables in
[self-hosting.md](self-hosting.md#local-development-without-docker) for both processes first (auth, an absolute
`DATA_DIR` and `DB_PATH`, `CONVEYOR_PROFILES_ROOT`):

```bash
CONVEYOR_ENGINE_STUB=1 CONVEYOR_SEED_DEMO_PRINTERS=1 bun run dev:worker
CONVEYOR_ENGINE_STUB=1 CONVEYOR_SEED_DEMO_PRINTERS=1 bun run dev:api
```

The web dev server (`vite dev` in `packages/web`) proxies `/api/`, WebSocket included, to the api and strips
the prefix, the same as Caddy, so the PWA only ever calls its own origin. Every API call in the PWA goes
through the `API` base in `lib/api.ts`, and every other path is a page. Two variables tune it:

| Variable | Default | What it does |
| --- | --- | --- |
| `CONVEYOR_API_TARGET` | `http://127.0.0.1:3000` | where the proxy sends API requests, for an api on another port |
| `CONVEYOR_DEV_ALLOWED_HOSTS` | empty | comma-separated extra `Host` names Vite accepts; a leading dot matches subdomains (`.example.dev`). Vite 5.4.12 and later refuse an unknown `Host` to block DNS rebinding, so set it when you reach the dev server through a tunnel or reverse proxy |

## Before you push

These are the commands CI runs, grouped by the check that runs them (`lint`, `format`, `audit`, `typecheck`,
`bundle`, `test`, `no-comments`, `file-size`).

```bash
bun run lint && bun scripts/checks/redis-pins.ts && bun scripts/checks/bun-version.ts && bun run check:casts
bun audit --audit-level=high
bun run format:check
bun run typecheck
(cd packages/web && bunx svelte-kit sync && bunx svelte-check && bunx tsc -p src/service-worker/tsconfig.json --noEmit && bunx vite build)
bun scripts/checks/layout-bundle.ts packages/web/.svelte-kit/output/client
bun run check:bundle
bun run test:coverage && bun run check:coverage
bun run check:test-leaks
bun run check:comments
bun run check:lines
```

The Redis Lua-guard tests in `packages/worker/src/status.test.ts` run only when `REDIS_URL` is set, and CI
fails without it. To match CI locally, start a Redis (`docker run --rm -p 6379:6379 redis:8-alpine@sha256:5af80107c1eeecb484a2269b80a26d12bfa6521787da4663bd9f19f60a163483`) and
export `REDIS_URL=redis://127.0.0.1:6379` before `bun run test:coverage`.

The root test preload, `scripts/test-env.ts`, sets `CONVEYOR_SEED_DEMO_PRINTERS=1`, so every database a test opens
gets the two demo printers. A test that needs production's empty default passes an env of its own without the flag,
such as `openDb(path, {})`.

A test leaves nothing behind. Make a temp dir with `tempDirs(prefix)` from `packages/shared/test/helpers`, which
removes every dir it made in the file's `afterAll`, or remove it yourself in a `finally`. CI's `test` job points
`TMPDIR` at a fresh empty directory for its test steps, and `bun run check:test-leaks` runs after both test runs:
it fails on any entry left in `$TMPDIR`, whatever its name and however it was made (`mkdtemp`, `mkdirSync`,
`Bun.write`), and on any key left in any Redis db. On one connection, it reads `INFO keyspace`, then `SELECT`s
each db that has keys and lists them with `KEYS *`, reporting them per db. It fails closed: an `INFO keyspace`
reply it can't read fails the check (no `# Keyspace` section, a reply that isn't text, or a db line it can't
parse), and so does a `KEYS` reply that isn't a list or lists fewer keys than `INFO` counts for that db (keys may have expired or leaked). It gives up after 5 s when Redis
doesn't answer, and at once when nothing listens. It never
rewrites `REDIS_URL`, so any URL form Bun's Redis client accepts works. That check is what catches a leak. The prefix scan below is a second
line of defence that names the file and line before a leak happens, and a shadowed name or a computed
`fs[name]` can slip past it. It also guards what the empty-`TMPDIR` check can't see: a dir that escapes
`TMPDIR`. Every temp name made
directly under `tmpdir()` starts with a prefix in `TEMP_PREFIXES` (`temp-prefixes.ts` there): `tempDirs` refuses
any other. `test-leaks.test.ts` reads every `mkdtemp`-family call in the repository's `.ts`, `.mts`,
`.cts`, `.js`, `.mjs` and `.cjs` files with TypeScript's parser (`scripts/checks/temp-prefix-scan.ts`), under any
name it is imported as or through `fs.`, and it fails closed. A call passes only when its first argument is
`join(tmpdir(), "<listed prefix>")` written out in place, with `join` or `resolve` and `tmpdir` under any import
name or as `path.` and `os.`, or `join(<dir>, "<literal>")` inside a dir the same file made that way. Anything
else fails, naming the file and line: a template that starts with `${...}`, a prefix in a variable or built
with `+`, `tmpdir()` or the joined path held in a const, `process.env.TMPDIR`, a literal `/tmp` path, or
`os["tmpdir"]()`. A prefix or a name inside a made dir that contains `/`, `\` or `..` fails, since it could put
the dir outside `TMPDIR`. Any use of a `mkdtemp`, `mkdtempSync`, `mkdtempDisposable` or `mkdtempDisposableSync`
name other than a direct call fails too: an alias, `.call`, `promisify(...)`, a `require` destructure or a
re-export. Two reviewed calls are the exceptions, listed with their reason in `REVIEWED`: `tempDirs`' own
call, and the coverage sweep's probe, which has to sit inside the repository. A test file that writes
to Redis calls `dropsItsRedisKeys()` as its last line: it notes the keys that exist before the file runs and
deletes the ones the file added, after the file's own teardown. It deletes every key that appeared meanwhile,
whoever wrote it, so the tests need a Redis of their own: never point `REDIS_URL` at one a running stack uses. A
key written while the file's modules load, before its first hook (BullMQ writes `bull:<queue>:meta` when a queue
is created), is already in that first snapshot, so the file removes it itself. Every api test file that loads
`queue.js` at import calls `closeQueue(process.env.REDIS_URL)` (`packages/api/test/helpers/close-queue.ts`) in
its `afterAll`: with a URL it reconnects the shared connection if an earlier file closed it, waits for it, and
obliterates the job queue, and it always disconnects both clients. `check:test-leaks` sees only what is left at
the end: three files flush a db of their own with `FLUSHDB` (`cancel-running-redis.test.ts` db 13,
`held-job-visible-redis.test.ts` db 14, and `redis-restart-boot.test.ts` db 12 on a Redis it starts itself), which
also hides any key an earlier file left in that db. A test that needs a db of its own takes one no other file uses:
12, 13 and 14 are taken by those three files, and 15 by `test-leaks-redis.test.ts`'s own probe keys. To find those, run each file alone against an empty Redis. The
check refuses to run without `TMPDIR`. To run it locally, `export TMPDIR="$(mktemp -d)"` before the tests and point
`REDIS_URL` at a Redis of its own, since it reports every entry and every key it finds.

CI's `test` job also runs the whole suite once more in a random order. The seed comes from the commit being
tested, so rerunning the job gives the same order. The log and job summary print the seed, the commit, a
command to check that commit out, and the command that reruns the order. On a pull request the commit is
GitHub's merge of the PR into its base, not the PR head, so check out the printed commit
(`git fetch origin <sha> && git checkout <sha>`) rather than your branch. `--seed` alone shuffles the order,
and the order also depends on the list of files bun starts from, which differs between machines. CI therefore
passes the test files explicitly, sorted byte-wise so every locale gives the same list
(`git ls-files '*.test.ts' ':!:tools/visual/**' | LC_ALL=C sort`). On the printed commit, run the printed
command to get the same order locally. A test that only fails there depends on what ran before it: make it
set up its own state.

`check:comments` is strict: one comment line or suppression anywhere fails it, and it prints each as
`path:line`. The only exemptions, and how one is added, are in [AGENTS.md §2](../AGENTS.md#2-no-comments).

The coverage baseline is one file per package, `scripts/checks/coverage/baseline/<package>.json`, each holding
a single line-coverage percent, so PRs that move different packages never touch the same file. If
`check:coverage` says a package is 0.5 or more above the committed baseline, you raised coverage: run
`bun run check:coverage:update` and commit the files it names; it rewrites only packages whose floor rose. If
it says `dropped below base`, add the tests that cover what you changed. On a run on `main` (only a `push`, the
daily `schedule` or a manual `workflow_dispatch`; every other event, and every other ref, still fails), a rise is a `::warning::` instead: two PRs that
each stay within half a point can add up to more once both land, and that is coverage going up, not a
failure. A pull request still fails on the rise, so the next one to run commits the higher floor with
`check:coverage:update`. A drop, a lowered baseline or a baseline above what is measured still fails on
`main`.

A package the checker starts measuring has no file on the base yet. `check:coverage` reads the `PACKAGES`
list from the base's `scripts/checks/coverage/summary.ts`, and for a package that list doesn't name, the
committed baseline is the floor: it must match what is measured, within half a point either way, and the log
says the package is new. A package the base lists still needs its base file, so a lost file can't become a
zero floor. If the base's list can't be read, every package is treated as listed.

Moving a test-only file out of `src/` into a declared helper folder lowers that package's number without any
real coverage being lost: the file leaves the denominator. That is the one case where a floor may go down, and
it is recorded where review sees it. Add an entry to `scripts/checks/coverage/baseline/reclassified.json`,
`{ "package", "from", "to", "floor" }`, and set the package's baseline to the measured value, the same number
as `floor`. `check:coverage` accepts the lower floor only for an entry the base does not already have, and
only when all of these hold:

- `from` is a counted source file of that package, and `to` is in that package's declared helper folder;
- git sees the commit range as a rename from `from` to `to` (`git diff -M90%`);
- `floor` equals the committed baseline;
- the move explains the whole drop: counting the moved file's lines on the base as fully covered brings the
  package back to at least the base's floor;
- nothing else in the repository changes. Every changed file is the recorded rename, a file under
  `scripts/checks/coverage/baseline/`, a Markdown file, or a file whose only changed lines are one-line
  imports or exports that follow the move. Both sides of each such line are resolved the way Bun resolves
  them, the old one on the base and the new one on the PR, and the new target must be the old target with
  the move applied. An import pointed at another file fails, and so does any other change anywhere,
  including root config such as `bunfig.toml`, `package.json` or a `tsconfig`.

Land other work in its own PR. What a whole-tree allowlist still can't see is left to the two-review gate.

Otherwise it fails and names the rule. The log prints how far the move could explain coverage, so a reviewer
sees the slack. Entries stay in the file as history and have no effect once they are on the base.

The coverage denominator is every code file (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.mjs`, but not `.d.ts`)
in `packages/api`, `worker`, `shared`, `web` and `plugins/*/*`. Only test code leaves it: a file named `*.test.*` or
`*.spec.*` (the name decides, not what the file contains), and the declared helper folders
`packages/api/test/helpers/`, `packages/shared/test/helpers/`, `packages/worker/test/helpers/` and
`packages/web/test/helpers/`.

Which lines of a file count depends on whether a test loads it. For a file a test loads, the lines are the
ones bun's own coverage run lists for it, so blank lines, closing braces and the continuation lines of a
multi-line string never count against it. For a file no test loads, the lines are the ones the sweep maps
when it imports the file, all at 0 hits.

Bun reports the last line of some functions that never ran as hit. The checker corrects that: in a loaded
file, a function whose first statement has 0 hits never ran, so every line of its body counts 0
(`scripts/checks/coverage/bodies.ts`, which finds function bodies with TypeScript's parser). A body with a
single statement has no earlier line to read, so there the function's own header line decides: listed with 0
hits, the statement counts 0 too. A first statement bun doesn't list at all (a `"use strict"`, an empty `;`)
proves nothing, so that body is left as bun reported it.

Two bun over-counts are left as they are:

- When `if (x) return 1;` sits on one line, a later `return -1;` that never ran reads as hit. That function
  did run, and bun's lcov has no branch records to tell which return was taken.
- A function whose first statement, or for a single statement its header, shares a line with code outside
  it (`items.map((x) => { return f(x); })` on one line) takes that outside code's count. It is never
  zeroed, so the check can only under-correct here, never zero code that ran.

A correction to how coverage is counted can make a package measure lower with no test lost. Floors are never
lowered for it. Until coverage catches up, a package's floor can read up to the correction's size above what
it measures; that stays within the half-point tolerance (`plugins` reads 97.38 against a measured 97.28 after
#579), and the floor follows once coverage rises past it again.

For `web` that means the TypeScript under `packages/web/src`: `lib/`, the route loaders (`+page.ts`,
`+layout.ts`) and the service worker. Svelte components (`.svelte`) are out of scope: `bun test` can't load
or measure them, so they are in neither the numerator nor the denominator, and the visual and end-to-end
tools are what exercise them. The sweep stubs the three build-time modules the web code imports, which only
Vite provides: `$app/env`, `$app/manifest` and `virtual:editor-chunks`. `packages/web/package.json` maps
`#lib/*.js` to `./src/lib/*.ts`, the way Vite already resolves it, so Bun can load a route loader too.

Because the helper folders and test files leave the denominator,
`check:coverage` fails when a module that still counts:

- imports something that lands in a helper folder or a `*.test.*`/`*.spec.*` file. Each quoted specifier is
  resolved the way Bun resolves it at run time (`Bun.resolveSync`, then `realpathSync`), so a relative path, a
  `package.json` `imports` or `exports` alias, a `tsconfig` `paths` alias and a symlink anywhere in the repo are all judged by where they
  really land. A specifier that doesn't resolve is skipped;
- names a `*.test.*` or `*.spec.*` file in an import;
- mentions `test` and `helpers` next to each other anywhere in its text (`\btest\W+helpers\b`). This is a text
  match, not a parse, so it also catches template literals, concatenation, variables, `path.join` and
  `import.meta.url`. A real source that trips it on a string has to reword the string.

It also fails on any tracked symlink under `packages/` or `plugins/`. Resolution follows a link only for a
quoted specifier, and the ban also covers a computed import through a linked folder. And it fails on a
`*.test.*` or `*.spec.*` file that never imports `bun:test`, because the name alone takes it out of the
denominator: a real module named like that has to be renamed. Any other module, including one kept in another `test/`
folder, is mapped by bun and counts; `bunfig.toml` sets `coverageSkipTestFiles = false` and ignores only those
helper folders and
`scripts/checks/coverage/sweep.ts` (the sweep runner itself) so it can. The sweep
that maps never-imported files fails when the whole sweep takes longer than 30 s; set
`CONVEYOR_COVERAGE_SWEEP_TIMEOUT_MS` to change that. The sweep runs as a child `bun test` without
`GITHUB_ACTIONS`, so the coverage checker's own tests, which make it fail on purpose (a hanging import, a
timeout of `soon`), don't post CI error annotations, and the child's output is printed only when a real
check needs it: `check:coverage` shows it when the sweep didn't finish or a file failed to import. Every error
`check:coverage` itself reports (a sweep that didn't finish, a file that threw while importing, an import of
test code, a ratchet failure) is printed as a plain line and, when `GITHUB_ACTIONS` is `true`, also as a
`::error::` annotation, so it shows in the run's annotation list.

Lines that hold only types leave the denominator, so writing a type inline or as a named `interface` measures
the same. The checker parses each file with TypeScript and drops a line only when every token on it sits inside
a type (a type annotation, a type literal, an `interface` or a `type` alias), apart from bare `,` and `;`. A line
with any other token stays counted, and so do `extends`/`implements` clauses and `enum`s.

The file-size and cast ratchets store no baseline. `check:lines` counts every file
([AGENTS.md §4](../AGENTS.md#4-size-limits)) in the PR's tree and in the base commit's tree. In CI the base is
the commit the PR's merge commit was built on (`HEAD^1`), the merge base with `main` for a manual run on another
branch, and the previous commit on `main` for a push; `scripts/checks/base.ts` picks it, as it does for `audit`,
the cast ratchet (`lint`) and the coverage ratchet (`test`). Comparing
with `main`'s newer tip instead would judge a PR against a tree it was never built on. A file the base has over
its limit may keep its length or shrink; any other file fails past 250 lines, or 150 for a `.svelte`
component. Shrinking a file needs no other change, so two PRs that shrink different files never conflict.

Because the allowance is the base's own tree, two PRs that each pass can still fail together, like two PRs
whose tests pass alone: one shrinks a long file and the other, checked on the older `main`, adds lines to it.
`main`'s push run then fails against the commit before it. A stored count turned that into a merge conflict
instead, and also made every pair of PRs that shrank neighbouring entries conflict.

## The PR flow

1. **Issue.** Find or open the issues the change answers.
2. **Branch** from fresh `main`: `<type>/<slug>`, for example `fix/cancel-during-slice`.
3. **Change** one concern; related small issues in one area count as one. Update the docs the change
   touches, in the same PR.
4. **Open the PR** with a Conventional-Commit title and every section of the template filled in. The body
   names each issue on its own line (`Closes #N` or `Part of #N`). Agent PRs carry the `agent` label and one
   `area/*` label.
5. **UI changes** attach before and after screenshots (and a GIF for motion) under `## Visuals`, with the
   head sha on the `Provenance:` line.
6. **CI** runs `lint`, `format`, `audit`, `typecheck`, `bundle`, `test`, `no-comments`, `file-size`, the three Docker builds, `orca slice`, and `compose`, which
   brings the whole stack up with the default settings, checks that Redis doesn't start and the api and worker run
   the SQLite queue, runs a job to done through Caddy, and checks the stack's hardening, starting the `redis`
   profile's service only for its own check. A new push cancels the older run for the same PR,
   and a new push to `main` cancels any older `main` push run, queued or running, so runner slots go to the
   newest commit. Scheduled runs, manual runs and re-runs of a `main` push run each get a group of their own:
   they never cancel the head's push run, and pushes never cancel them.
7. **Review.** A separate reviewer agent posts `conveyor/adversarial-review`, following
   [review-rubric.md](review-rubric.md). It may start before CI finishes. Fix or rebut every `[S0]` and
   `[S1]` finding, then push; the reviewer re-reviews the new head.
8. **Merge.** The merge tooling squash-merges once every required check and the review status are green on
   the same head. `do-not-merge` stops it.

## Changing the rules

Changes to the rules themselves, the checkers, CI and the compiler and linter config are guardrail paths. They
change in their own PR and need a second, independent review; the list and the gate are in
[AGENTS.md §12](../AGENTS.md#12-guardrail-paths).

### Settings drift

`scripts/checks/env-settings.test.ts` runs in `bun test`, with its scanner and exception tables in `env-settings.ts`. It keeps the settings the API and worker read in step with
`docs/self-hosting.md`, `.env.example` and `docker-compose.yml`. Beside it, `scripts/checks/env-shipped.test.ts` keeps
the dev-only settings and any Bun preload (`test-env`, `--preload`, `--require`, `--import`, `bun -r`, `BUN_OPTIONS`)
out of `docker-compose.yml`, `.env.example`, `scripts/docker-entrypoint.sh` and every `packages/*/Dockerfile`, with
Dockerfile continuation lines joined first, and keeps `preload` under `[test]` in `bunfig.toml`.

- **What it finds:** in the non-test sources of `packages/api`, `packages/worker`, `packages/shared` and `plugins/*/*`:
  - `env.NAME`, `env?.NAME`, `env["NAME"]` and `env?.["NAME"]`, on `env` or `process.env`;
  - destructured reads from `env`, `process.env` or `Bun.env`, with or without a rename or a default (`const { NAME = "1" } = process.env`);
  - `env[ID]` where the same file sets `ID = "NAME"`;
  - any `X_ENV = "NAME"` constant;
  - with a setting prefix (`CONVEYOR_`, `ELEGOO_`, `MOONRAKER_`, `PRINTER_`, `UPLOAD_`, `MAX_UPLOAD_`, `WORKER_`): a quoted name, a `.NAME` property read off any object, and a name in any destructuring pattern (`const { NAME } = source`, `({ NAME }: Env) =>`), so an env passed in under another name still counts.
- **Who reads it:**
  - A read under `packages/api` belongs to the api, and a read under `packages/worker` or `plugins` to the worker.
  - A name read in `packages/shared` must be listed in the test's `SHARED_READERS`, with the services that use it.
- **What it requires:**
  - Each setting has a row in the settings table and a line in `.env.example`.
  - Each service that reads a setting gets it in its own Compose `environment:`, and no service gets a setting it doesn't read.
  - Each Compose line passes its own value, as `NAME=${NAME:-default}`, unless the name is internal or fixed in Compose. No line has an empty value, and no service names a key twice.
  - Every exception is listed with a reason: internal paths, docs-only, fixed in Compose, or not read by code.
  - A documented or listed name the code no longer reads fails, and so does an exception for one.
- **What fails rather than passing unseen:** any `env[...]` or `env?.[...]` whose key isn't a quoted name or a local constant: a member such as `KEYS.x`, a template literal, or a concatenation. Name the setting in a constant instead.
  - The one exception is `GENERIC_PARSERS`, which allows a single parameter name in each of three files: `envVar` in `heartbeat.ts`, and `name` in Moonraker's `poll.ts` and Elegoo's `settings.ts`. Those parsers' callers pass names the scan counts.
  - Any other unnamed key in those files still fails, and an entry whose key no longer appears there fails too.
- **What it can't see:**
  - An unprefixed name read off an env under another name: `source.LOG_LEVEL`, `const { LOG_LEVEL } = source`, or a typed parameter `({ LOG_LEVEL }: Env)`.
  - A destructuring pattern that nests another (`{ a: { NAME } }`).
  - An unprefixed name passed straight to a helper, other than through an `X_ENV` constant.
  - A caller of a generic parser that passes a name built at run time.
  - Reads in `packages/web`, `scripts` or `tools`.
  - A quoted or property name with a setting prefix that isn't a setting counts as one. That's a false alarm rather than a miss.

### Dependency audit

The `audit` CI job runs `bun audit --audit-level=high`, which reads `bun.lock` and fails on any high or critical
advisory. The job skips only the advisories listed in `.github/audit-baseline.json`, which maps bun's numeric
advisory id (the `--ignore` value) to its GHSA id. The baseline records the advisories present when the job
was added; #231 tracks fixing them. To see the current findings, run `bun audit --audit-level=high`.

Which baseline the job uses depends on the run. Each run picks one base commit, and uses it both to read the base's baseline and to compute the diff (`git diff --no-renames --name-only <base> HEAD`):

| Run | Base commit |
| --- | --- |
| A pull request | `HEAD^1`, the first parent of the merge commit GitHub checks out, so a re-run judges the same base even after `main` moves |
| A manual run on any branch except `main` | `git merge-base origin/main HEAD`, so a dispatch can't launder a PR's red `audit` |
| A push to `main`, or a manual run on `main` | none |

With a base, the job skips only the entries both the base's and the branch's baseline list. When the diff is `.github/audit-baseline.json` alone, it uses the branch's own file. Without a base, it uses the checked-out tree's file.

When there is a base, every id the branch's baseline adds over it must appear in `bun audit --json` on that tree, or the job fails naming the id. That stops a PR from pre-seeding an id for an advisory that doesn't exist yet. If the base can't be resolved, the job fails. If either baseline or the audit output is empty or isn't a JSON object, the job fails and says which.

### Image scan

`bun audit` sees only npm packages. Each `Docker build (<service>)` job also scans the image it built with `scripts/checks/scan-image.sh`, which runs Trivy pinned by digest and looks for vulnerabilities that already have a fix: in Debian packages, in the base images and in anything else the image holds. A fixed high or critical finding fails the job unless `.github/image-scan-allowlist.yaml` accepts it. The findings, and the accepted ones as suppressed, go in the job summary and the `image-scan-<service>` artifact. Usually the fix is an OS refresh or a newer base image. To scan an image you built locally (the script writes `image-scan.txt` in the current directory, and keeps Trivy's database in `$TRIVY_CACHE`, default `~/.cache/trivy`):

```sh
scripts/checks/scan-image.sh conveyor-api
```

The allowlist is for a finding that can't be fixed yet, reviewed like code. Each entry is a Trivy ignore rule with an `id` (a CVE or GHSA id, no wildcards), a `statement` giving the reason it's accepted, and an `expired_at` date at most 180 days away. `image-scan-allowlist.test.ts` refuses an entry without all three, a date that doesn't exist (`2027-02-30`), a key given twice (YAML would keep only the last), and any other kind of suppression. Once `expired_at` passes, Trivy stops accepting the entry and the scan fails again until it is fixed or renewed in a reviewed PR. Delete an entry in the PR whose upgrade fixes it. `scan-image.test.ts` runs the script with a stand-in `docker` and pins it failing closed: a scan that finds something, a database download that fails three times, and a missing allowlist each exit non-zero, and every Trivy run must use an image pinned by digest.

`Docker build (worker)` builds without OrcaSlicer (`ORCA_ENABLE=0`). The `orca slice` job builds the worker with it (`ORCA_ENABLE=1`) and scans that image the same way, into the `image-scan-worker-orca` artifact, so OrcaSlicer's bundled files are scanned too. `release.yml` scans each image it pushes, per architecture, into `image-scan-<service>-<arch>`. It pulls the image, then runs `docker logout ghcr.io`, which removes the stored GHCR login from the runner's Docker config before Trivy starts. That is a small step: a container with the Docker socket is root on the runner, so the real protection is that Trivy is pinned by digest. The script downloads Trivy's vulnerability and Java databases once, with up to three tries, and scans from that copy. The Java database is what lets Trivy report a JAR's CVEs; without it a scan of an image with a JAR fails instead of reporting. A fixed high or critical finding the allowlist doesn't accept fails the build job there too. Neither the job that creates the GitHub Release page (`attach OpenSCAD source`) nor the one that tags images (`publish`) runs then. The pushed image stays in GHCR untagged, by digest only. Nothing pulls an untagged digest, but you can delete that version from the `conveyor-<service>` package's page on GitHub.

A build cache can hand an image an OS-package layer built weeks ago, with packages missing later security fixes. Two things keep those layers current:

- **Base images are pinned by digest** in every `FROM` (`oven/bun:debian@sha256:…`). Dependabot's weekly `docker` update bumps the digest, and a new digest rebuilds every layer above it. Check that the first digest-only bump of `node:26-bookworm-slim` (same tag, new digest) actually arrives: a Dependabot experiment flag can suppress digest-only updates. If none has come after two weekly runs while the tag moved upstream, bump that digest by hand.
- **The api, worker and web images' apt layers take an `OS_REFRESH` build argument.** Each runs `apt-get upgrade`, so it picks up Debian's security fixes newer than the base image. CI's image jobs and `release.yml` pass `scripts/os-refresh-key.sh`'s key, a short hash of the package lists `apt-get upgrade` reads.
  - **What it hashes:** for each suite the images use (`bookworm`, `bookworm-updates` and `bookworm-security` for web; `trixie`, `trixie-updates` and `trixie-security` for the api and worker), the `SHA256` of `main/binary-amd64/Packages` and `main/binary-arm64/Packages` in that suite's `InRelease` on `deb.debian.org`.
  - **When the layer rebuilds:** the key changes only when one of those lists does. A Debian fix rebuilds that layer, and the layers above it, in the next CI run. The same packages keep the cached layer however many days pass, and a republished `InRelease` with unchanged lists keeps it too. Without that, a layer cached earlier the same day kept the old package, and its scan failed until the key next changed.
  - **When it fails:** the script fails the step if it can't read an `InRelease`, if one lists no `Packages` checksum for either architecture, or if neither `sha256sum` nor `shasum` is installed. `apt-get update` would fail on the same archive anyway.
  - **Order:** `release.yml` picks the key before it logs in to GHCR.
  - **Across architectures:** each architecture's job reads the lists when it starts. Jobs on either side of a Debian publish get different keys, and each upgrades to the packages current at its start, so neither image misses a published fix.
  - **Other layers:** the `deps` stage (`bun install`) and the OpenSCAD source build don't use it and stay cached. The web image installs no OS packages beyond its pinned base image's own, which the same `apt-get upgrade` refreshes, and it drops the npm bundled with Node, which it never runs.

CI also runs on a daily schedule (00:07 UTC), so `main`'s images are built and scanned against Trivy's latest database even on a day with no merges. The build reuses the cached OS layer unless Debian's package lists changed.

- **Removing an entry:** delete it in the PR whose upgrade fixes the advisory. If the advisory is still
  present, that PR's `audit` fails.
- **Adding an entry:** a PR can't add a dependency and its entry together, because the base doesn't list the
  entry yet. An entry for an advisory already on `main` lands in a PR that changes only
  `.github/audit-baseline.json`. That PR's `audit` uses its own file and passes, and it can't add a
  dependency. It's a guardrail change, so it needs both reviews. After it merges, the push run on `main` uses
  the new file, so `main` stays green.

### Pinned actions

Every third-party action in `.github/workflows` is pinned to a full commit SHA. The YAML can't say which
release a SHA is, because the no-comments check covers YAML, so this table does. Each SHA is the commit the
release tag pointed to when it was pinned.

| Action | Release | Commit |
| --- | --- | --- |
| `actions/checkout` | `v4.4.0` | `11d5960a326750d5838078e36cf38b85af677262` |
| `actions/cache` | `v4.3.0` | `0057852bfaa89a56745cba8c7296529d2fc39830` |
| `actions/upload-artifact` | `v4.6.2` | `ea165f8d65b6e75b540449e92b4886f43607fa02` |
| `actions/download-artifact` | `v4.3.0` | `d3f86a106a0bac45b974a628896c90dbdf5c8093` |
| `actions/setup-node` | `v7.1.0` | `949feb2413d6458794dcd2491c4babbbce0c15c1` |
| `oven-sh/setup-bun` | `v2.2.0` | `0c5077e51419868618aeaa5fe8019c62421857d6` |
| `docker/build-push-action` | `v6.19.2` | `10e90e3645eae34f1e60eeb005ba3a3d33f178e8` |
| `docker/login-action` | `v3.7.0` | `c94ce9fb468520275223c153574b00df6fe4bcc9` |
| `docker/metadata-action` | `v5.10.0` | `c299e40c65443455700f0fdfc63efafe5b349051` |
| `docker/setup-buildx-action` | `v3.12.0` | `8d2750c68a42422c14e847fe6c8ac0403b4cbd6f` |

To bump an action, resolve the new release tag to its commit and update the workflows and this table in the
same PR. For an annotated tag, follow the tag object to the commit it points to.

```bash
gh api repos/<owner>/<action>/git/ref/tags/<tag> --jq .object
```

### Dependency updates

`.github/dependabot.yml` opens update PRs every week, at most 5 open per ecosystem:

| Ecosystem | Covers | Grouping | Title prefix |
| --- | --- | --- | --- |
| `bun` | `bun.lock` and every workspace `package.json`, plus the own `package.json` and `bun.lock` of `tools/visual` and `scripts/perf` | minor and patch in one PR (`minor`) across all three directories, majors one per PR per directory | `fix(deps)`, or `chore(deps)` for dev dependencies |
| `github-actions` | the SHA pins in `.github/workflows` | minor and patch in one PR (`minor`); majors are ignored | `ci` |
| `docker` | the `FROM` lines in `packages/{api,web,worker}/Dockerfile` | minor and patch in one PR (`images`), majors one per PR | `fix(deps)` |
| `docker-compose` | the `image:` lines in `docker-compose.yml` (`caddy`, `redis`) | one PR per image | `fix(deps)` |

The group names are short, so a title for several updates, such as
`fix(deps): bump the images group across 3 directories with 12 updates`, stays within 72 characters. A
group with a single update is titled after its package instead (`bump <package> from <old> to <new> in the
minor group`), which a long package name or version can push past 72; step 1 of the adoption below fixes
that title. Compose images get one PR each, so each is reviewed on its own. Both are pinned by digest
(`caddy:2@sha256:…`, and Redis's `8-alpine` tag with its digest), so Dependabot opens a PR when the image
behind the tag is rebuilt, not only on a new major. `tools/visual` and `ci.yml`'s `compose` job both read the
caddy pin from the `caddy` service in `docker-compose.yml`, so one bump moves all three. The Redis pin also
lives in the files step 4 below lists, which Dependabot doesn't touch.

`tools/visual` isn't a workspace member, so the `bun` entry lists it as a second directory
(`directories: [/, /tools/visual, /scripts/perf]`) rather than in a separate entry, and `scripts/perf`, which holds only Lighthouse for the Make measurement, is listed the same way. Both then share one schedule, PR limit,
`minor` group and set of ignores, and a shared tool such as `typescript` or `@types/bun` moves in both in the
same grouped PR.

Dependabot reads the text `bun.lock`; it does not support the old binary `bun.lockb`. Every `FROM` line is
pinned by digest, so the `docker` entry bumps each base image's digest when its tag (`oven/bun:debian`,
`debian:trixie-slim`, `node:26-bookworm-slim`) is rebuilt, and only `node` also moves by version.
Action majors are ignored because a new major usually changes inputs, so it gets its own PR by hand.
`@types/bun` gets patch updates only: it stays on the minor of the Bun that CI runs (`BUN_VERSION` in
`ci.yml`), so it moves in the PR that bumps CI's Bun. The `lint` job's "CI, dev tooling and every image run the same Bun" step
(`bun scripts/checks/bun-version.ts`) runs `bun --version` in each `oven/bun` digest the Dockerfiles pin and fails
when it, `mise.toml`, the root `engines.bun` (`>=` that version), either `@types/bun`, or any `bun-version` in a
file under `.github/workflows` differs from `BUN_VERSION`. A workflow may also use `${{ env.BUN_VERSION }}` when
it sets `BUN_VERSION` itself, and every `oven-sh/setup-bun` step must pin a `bun-version`. So a Dependabot digest bump that brings a new Bun fails until that PR also moves CI's Bun, and the
tests run on the Bun the images ship. The root and `tools/visual` both pin it to `~1.4.5` for
that reason. TypeScript majors are ignored as well: TypeScript 7, the native compiler, drops the JS compiler API
that SvelteKit 3, `svelte-check` and the coverage checker's `type-lines.ts` need (#281 has the details). The
ignore lives here rather than as a `@dependabot ignore` comment, so it covers all three directories and shows in
review. Node image majors are ignored too: Node moves to the next LTS line on purpose, and the odd-numbered
releases in between are never LTS.

A Dependabot PR doesn't follow the PR rules on its own. A builder adopts each one as its author session before
it goes to review:

1. Retitle it to RUBRIC §12 if needed (72 characters at most, an allowed type and scope).
2. Rewrite the body to the PR template, ending with that builder's `Author-Session:` line.
3. For a `github-actions` PR, push a commit that updates the pinned-actions table above with the new release
   and commit for each bumped action.
4. For any Redis bump, a new digest or a new major, bump the pins Dependabot doesn't update in the same PR: the `test` job's `redis` service
   in `.github/workflows/ci.yml`, `tools/visual/stack.ts` (`redisContainer`), `tools/visual/stack.test.ts`, and
   the local `docker run --rm -p 6379:6379 redis:8-alpine@sha256:5af80107c1eeecb484a2269b80a26d12bfa6521787da4663bd9f19f60a163483` hint under "Before you push" on this page.
   The
   `lint` job's "One Redis image in every pin" step (`bun scripts/checks/redis-pins.ts`) fails while any of these, or `docker-compose.yml`'s `redis` service, has no Redis image reference or names a different one. A Docker Hub prefix (`docker.io/library/`) reads as the same image; any other registry or namespace is a different one. The check stays while the `redis` profile ships for the move from the retired Redis queue, and goes with it (#894).
   Then check the upgrade on an existing data volume before merging. The CI `compose` job pre-seeds only the
   Caddy volumes and starts the `redis` profile's service only for its hardening check, on a fresh volume, so it can't catch a volume the new Redis can't read, and once
   the new Redis has rewritten the volume, going back to the old image may not work.

   Run it through `docker compose`, not a bare `docker run`. Compose starts Redis as uid `999:1000` with a
   read-only root filesystem and only `/data` writable, as in production. A bare run as root would hide a new
   image that can't write the volume the old one left behind.

   1. On `main` (the old tag), run the stack in Redis mode, then stop the worker so a job stays queued:
      `export CONVEYOR_QUEUE=redis COMPOSE_PROFILES=redis` (keep both set for every step below), then
      `docker compose up -d` and `docker compose stop worker`.
   2. Seed a probe key and a queued job. Run `docker compose exec redis redis-cli SET conveyor:upgrade-probe 1`,
      log in, submit a job with `POST /api/jobs`, and note its `jobId`.
   3. Flush and record: `docker compose exec redis redis-cli SAVE`, then
      `docker compose exec redis redis-cli DBSIZE`. Note the count.
   4. `docker compose stop redis`, check out the PR branch (the new tag), then `docker compose up -d redis`
      on the same `redis_data` volume.
   5. It passes only when all four hold (each `redis-cli` through `docker compose exec redis`):
      - `docker compose ps redis` shows `healthy`.
      - `redis-cli GET conveyor:upgrade-probe` returns `1`.
      - `redis-cli DBSIZE` matches the count from step 3.
      - The queued job survived: `redis-cli EXISTS bull:conveyor-jobs:<jobId>` returns `1`, and
        `redis-cli LPOS bull:conveyor-jobs:wait <jobId>` returns a number, not `(nil)`.

   Check the job in Redis, not through `GET /api/jobs/active`. That route lists only jobs the worker has reported
   on, so with the worker stopped it is empty on the old Redis too. Put the four results in the PR's How
   verified section.

Once anyone but Dependabot pushes to its branch, Dependabot stops rebasing that PR. From then on the builder
keeps it current with `main` by merging `main` in. Commenting `@dependabot recreate` throws the pushed commits
away.

## Toolchain notes

`mise.toml` pins Bun, which is both the package manager and the runtime: it runs TypeScript directly, so there is no build step. Node 26 is pinned too: vite runs under `node` when one is on `PATH`, and SvelteKit 3 needs Node 22.17 or later. CI's `typecheck` job and the Visual evidence workflow set up the same Node 26 with `actions/setup-node`, so the `bunx` tools there don't run on whatever Node the runner image ships. The `typecheck` job also type-checks the service worker (`tsc -p src/service-worker/tsconfig.json` from `packages/web`, with the repo's single TypeScript 6.0.3 from the root `package.json`), which `svelte-check` doesn't cover. `bunfig.toml` points installs at the public npm registry, so a machine whose global config names a private mirror still resolves the same packages.

The web image builds the SvelteKit PWA with Bun and serves the `adapter-node` output with Node. Every Dockerfile copies the `package.json` of every workspace member before `bun install --frozen-lockfile`, even the members that image never imports (the web image copies the worker's and every plugin's). `--frozen-lockfile` checks the whole workspace graph against `bun.lock`, and a missing manifest makes bun report `lockfile had changes` and abort. A new workspace package needs a `COPY` line in all three Dockerfiles.

The PWA's service worker, `packages/web/src/service-worker/index.ts` (with its own `tsconfig.json` extending `$app/tsconfig/service-worker`), is a minimal offline app-shell cache. On install it precaches the build's immutable assets and the `static` files (`immutable` and `assets` from `$app/manifest`, under a cache named after `version` from `$app/env`), and answers those paths cache-first. The lookup passes `ignoreVary: true`, because these paths are content-hashed and never change. `vite preview` answers chunks with `Vary: Origin`, and a module script's request carries an `Origin` header that the install's `addAll` request didn't, so a plain `caches.match` missed every chunk: offline client navigation failed with a 500, and so did any lazy `import()`. In production, adapter-node sends `Vary: Accept-Encoding`, `Cache-Control: public,max-age=31536000,immutable` and a precompressed `Content-Encoding: br`, and Caddy's `encode` keeps `Vary: Accept-Encoding`. The worker relies on none of them: it matches by URL alone. When a route still can't load and `/_app/version.json` is unreachable, `+error.svelte` shows "Can't reach Conveyor" instead of a 500. `precached` in `precache.ts` leaves out `*.wasm`, three's `draco_*` and `basis_*` decoders, legacy `*.woff` fonts and the non-Latin font subsets, which the app never needs offline. It also leaves out the profile editor's CodeMirror chunk, which Settings loads on demand: the `conveyor:editor-chunks` plugin in `vite.config.ts` lists every client chunk that only the editor reaches: chunks holding `@codemirror` modules or `lib/code-editor.ts`, and their static imports, less anything another entry or route also imports, hands that list to the worker as `virtual:editor-chunks`, and writes it to `.svelte-kit/output/editor-chunks.json`. SvelteKit names every chunk by hash alone, so the chunk can't be singled out by name. Without a connection, the editor page says it needs one to load. It never caches API or websocket traffic. Only the precached paths are cached at all, but it also skips everything under `/api/`, so an API path added to the precache by mistake can't serve a stale catalog.

## Releases

Pushing a `v*` tag, or running `.github/workflows/release.yml` by hand, builds the `api`, `web` and `worker` images and publishes multi-arch (amd64 and arm64) manifests to GHCR, authenticated with the built-in `GITHUB_TOKEN`. The image path is `ghcr.io/<owner>/conveyor-<service>` with the owner lowercased, because GHCR requires a lowercase path and the owner (`OnlyOneByte`) is mixed-case. Each image and architecture builds on a native runner, because the worker's engine downloads are too heavy to emulate. Each build pushes an untagged image by digest; a per-service job joins the two digests into one tag set: `x.y.z`, `x.y`, `latest` (tag runs only) and `sha-<short>`. A manual run on a branch therefore never moves `latest`. Release builds keep `ORCA_ENABLE` at its `auto` default, unlike CI, which disables Orca. The build cache uses `mode=min`: exporting every intermediate layer of the multi-gigabyte worker image was the likely cause of the v0.1.0 arm64 failure. A newer run for the same ref cancels the older one. Each build pushes a SLSA provenance attestation (`provenance: mode=max`) and an SPDX SBOM (`sbom: true`) with its image, and the multi-arch tag carries both; `docker buildx imagetools inspect <image>:<tag> --format '{{json .Provenance}}'` (or `.SBOM`) reads them.

### Bundle budget (`bun run check:bundle`)

CI's `bundle` job builds the web app and runs `scripts/checks/bundle.ts` on `packages/web/.svelte-kit/output`. Run it locally after `bunx vite build` in `packages/web`.

- **Initial JS** for a route is every chunk its first load fetches: the client entries plus the route's layout and page nodes (from the server manifest), and their static imports from `.vite/manifest.json`, gzip -9. Dynamic imports don't count. Every page route is measured, and finding none fails the check, as does a budgeted route the build doesn't have or no budget for `/`. Every route needs its own limit in `scripts/checks/bundle/budget.json`, so a new route fails until it has one (the error suggests about 10% over what it measures); the committed limits are about 10% over each route's measured size. No route's initial JS may contain Zod (its `ZodError` class) or build code at runtime, which the strict CSP refuses; this checks each route's own first-load graph, where `layout-bundle.ts` covers only the shared bundle. Building code is found in each chunk's syntax tree (`scripts/checks/bundle/builds-code.ts`, TypeScript's parser), so text inside strings, such as a CSP's `'unsafe-eval'`, never counts. It flags any reference to `eval` or `Function` as a value: called directly, through `globalThis`, `window`, `self` or `global` (`globalThis.eval(`, `window["eval"]`), destructured (`const { Function: F } = globalThis`) or in a shorthand object (`{ eval }`). It also flags `Function` read off any object (`root.Function("return this")()`, as lodash and core-js do). A global reached through another global counts as that global (`window.self.eval(`). Reading `.constructor` off a function, arrow, generator or async function, or off `Object.getPrototypeOf` of one, counts too, since that is a saved `Function`, `AsyncFunction` or `GeneratorFunction` (`const AsyncFunction = async function () {}.constructor`, as Vite's module runner does). It also flags a function's `.constructor` called with a string, and `setTimeout` or `setInterval` given a string. It leaves alone `x instanceof Function`, `typeof Function`, `Function.prototype`, property and method names, and `eval` on any other object (`client.eval(...)`). It is still a heuristic, and these get past it: a global name assembled from runtime strings; `eval` read off a global through an alias (`const g = globalThis; g.eval(…)`) or through `top`, `parent` or `frames`; a compiler reached with `.call` or `.apply` (`setTimeout.call(null, "…")`); a timer whose string isn't a literal (`setTimeout(code)`); a saved constructor read off anything but a function literal or `Object.getPrototypeOf` of one: a class expression (`(class {}).constructor`), a method read off an object (`[].map.constructor`), a bound function (`f.bind(x).constructor`), a function held in a variable (`const f = () => {}; f.constructor`), or a destructured `constructor` (`const { constructor: F } = () => {}`); and code a page loads with `import()` from `onMount`, because only static imports count toward a route's first load. And no route's initial JS may contain three.js (a chunk counts as three.js when any module it was built from sits under `node_modules/three/`, or its code carries three's `__THREE__` signature, which also catches a vendored copy; `vite.config.ts`'s `chunkModules` plugin writes those module ids per chunk to `.svelte-kit/output/chunk-modules.json` on every client build).
- **Precache** is the exact list the built `service-worker.js` hands `cache.addAll` on install: the check runs the worker's install handler in a sandbox (`node:vm`) with stub `self` and `caches`, so any filter in the worker counts. The `precached` filter is tested on its own in `precache.test.ts`. A worker that registers no install handler, or precaches nothing, fails the check. It fails when an immutable `.js` or `.css` is left out (the editor chunks from `editor-chunks.json` excepted), when the build lists no editor chunk, when an editor chunk is precached, and when raw or gzip size grows more than 10% past the committed numbers. When the growth is wanted, run `bun run check:bundle:update` and commit `budget.json`; CI refuses `--update`. A `budget.json` without positive numbers fails the check instead of passing it. `budget.json` is also compared with the base branch, like the other ratchets: a route's limit may not rise or be dropped, and the precache numbers may not rise more than 10% in one change. CI passes the base with `--base`; locally it defaults to `origin/main`.

### Measuring Make (`make-perf.yml`)

An optional job compares how fast Make (`/`) loads on two refs, on a CI runner instead of a busy laptop. It runs only when asked: add the `measure:make` label to a PR (it compares the PR's base with its head), or run **Make performance** from the Actions tab with a `base` and a `head` ref.

- It builds the web app at both refs and serves both through one Caddy configured like production: `encode gzip zstd`, TLS, and `/api` stripped and proxied, all on 127.0.0.1 with Caddy's admin API off. One api (SQLite queue, auth disabled) serves both. Every port is picked free at start, so a run can't collide with anything else on the machine, including a local run of the script.
- Lighthouse, at the version `scripts/perf/package.json` pins (`jq -r .dependencies.lighthouse scripts/perf/package.json`, the same value the job summary's header shows), runs on each with its default mobile settings and simulated throttling: one warm-up each, then `runs` rounds (10 by default) in alternating order, base first on odd rounds, head first on even ones.
- The job summary has the medians of time to interactive, first contentful paint, largest contentful paint and total blocking time, with the change. A run Lighthouse fails or reports as failed is left out, the job carries on, and the run counts show it. The summary is written even when an earlier step fails. The raw reports are in the `make-perf` artifact, and a failed run's report, when Lighthouse wrote one, is kept there as `failed-<base|head>-<n>.json` (`failed-warmup-<base|head>.json` for a warm-up).
- The job fails when either side has fewer than half of `runs` succeed (5 of 10, 3 of 5), so a run where Chrome never started can't pass with an empty table.
- Lighthouse and its whole dependency tree are pinned by `scripts/perf/package.json` and `scripts/perf/bun.lock`, installed with `bun install --frozen-lockfile`. Dependabot's `bun` entry covers that directory too. To run the script locally, install there first; `LIGHTHOUSE` can point it at another Lighthouse, as a path or a command on `PATH` (`LIGHTHOUSE=lighthouse`).
- Every label added to any PR starts a **Make performance** run, which skips at once unless the label is `measure:make`. GitHub can't filter `labeled` events by name before a run is created.
- `scripts/perf/make-ab.sh` and `scripts/perf/summary.ts` do the work; the job runs them from the workflow's own commit, so either ref can predate them.

