# Changelog

## Unreleased

### The Redis queue is retired (#10)

- **Take a full backup before you upgrade.** The upgrade is one-way: once jobs have run on SQLite, going back means restoring that backup ([Back up and restore everything](docs/self-hosting.md#back-up-and-restore-everything)).
- **What changes:** SQLite is the only job queue. `CONVEYOR_QUEUE=redis` makes the api and the worker refuse to start with a message that says what to do. The api no longer uses Redis at all.
- **Upgrading an install that ran the Redis queue:** remove `CONVEYOR_QUEUE=redis` from `.env`, keep `COMPOSE_PROFILES=redis` for the first start, and upgrade. On its first start the worker reads the Redis queue once and moves it to SQLite:
  - waiting, paused, held and other delayed jobs keep their place in line;
  - a job canceled while it waited stays canceled;
  - a job that was running when the old worker stopped is failed with "the worker stopped before recording how this job ended; check the printer before you retry", and its printer is held if it had reached the printer.

  The worker logs one line with the counts and never reads Redis again. Then remove `COMPOSE_PROFILES=redis` and run `docker compose stop redis`. If the worker can't reach Redis on that first start, it refuses to start and says how to start Redis once. Steps: [docs/self-hosting.md](docs/self-hosting.md#upgrading-to-the-release-that-retires-the-redis-queue).
- **Kept for one more release:** the migration, `REDIS_URL` for the worker and the `redis` Compose profile. The release after next removes them, so an install that skips releases must stop at this one first.

### A new install starts with no printers (#883)

- **What changes:** a new database gets the bundled slicer profiles and no printers, so a first-time user sees **Add your first printer** instead of two placeholder printers that can't answer.
- **Existing installs:** nothing changes. A database that has been opened before keeps its printers, including the two demo ones if you never removed them; delete them on Printers if you don't use them.
- **Development:** `CONVEYOR_SEED_DEMO_PRINTERS=1` seeds the demo printers "Garage Klipper" and "Elegoo Neptune" into a new database. The tests and the visual stack set it ([docs/self-hosting.md](docs/self-hosting.md#local-development-without-docker)).

### Printer address passwords are kept encrypted (#870)

- **What changes:** a `user:pass@` in a printer's address is moved, on first start, into that printer's encrypted secrets. Settings and backups of `conveyor.db` show the address without it. Clearing the printer's saved secrets removes it.
- **Rolling back:** earlier releases read the address without the `user:pass@`. After a rollback, enter it in the address again, or restore a `conveyor.db` backup taken before the upgrade.

### MOONRAKER_API_KEY is retired (#860)

- **What changes:** the worker no longer sends `MOONRAKER_API_KEY` to Moonraker printers that have no key of their own, so a printer pointed at a new host can't collect it.
- **Upgrading:** first check each Moonraker printer's address in Settings, since the key is saved on every key-less one as it stands. On its first start, the worker saves the key, encrypted, on each Moonraker printer without one, then stops reading it; remove it from `.env`. Save the key on printers you add later in Settings. Details in [docs/self-hosting.md](docs/self-hosting.md#upgrading-to-the-release-that-retires-moonraker_api_key).

### The SQLite job queue is the default (#19)

- **What changes:** jobs wait and run in the SQLite database, and the default stack no longer starts the `redis` service. `CONVEYOR_QUEUE_UNSTABLE` is gone: remove it from `.env`.
- **Upgrading an install that ran the Redis queue** (every install before this release, unless `.env` said otherwise): see [The Redis queue is retired](#the-redis-queue-is-retired-10) above. The worker moves the queue to SQLite on its first start, so you don't need to empty the belt first.
