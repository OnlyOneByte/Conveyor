# Changelog

## Unreleased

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

- **What changes:** `CONVEYOR_QUEUE` defaults to `sqlite`. Jobs wait and run in the SQLite database, and the default stack no longer starts the `redis` service. `CONVEYOR_QUEUE_UNSTABLE` is gone.
- **Redis is opt-in:** set `CONVEYOR_QUEUE=redis` and `COMPOSE_PROFILES=redis` in `.env`.
- **Upgrading an existing install** (it ran the Redis queue unless `.env` said otherwise): choose before you upgrade.
  - **Keep Redis:** add `CONVEYOR_QUEUE=redis` and `COMPOSE_PROFILES=redis` to `.env`, then upgrade.
  - **Move to SQLite:** wait until **Jobs › On the belt** is empty, upgrade (`docker compose up -d --build`, without `--wait`, since the worker is expected to refuse at first), then run `docker compose --profile redis up -d --wait` once. Until Redis has been checked and found empty, the worker refuses to start, so with the belt emptied first no queued job is left behind. Then `docker compose stop redis`.
  - **Already on SQLite:** remove `CONVEYOR_QUEUE_UNSTABLE` from `.env`.

  The full steps, the refusal messages and rolling back are in [docs/self-hosting.md](docs/self-hosting.md#upgrading-to-the-release-with-the-sqlite-queue-as-the-default).
