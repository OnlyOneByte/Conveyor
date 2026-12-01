# Self-hosting Conveyor

Conveyor runs as a Docker Compose stack: Caddy (TLS and routing), `web` (the PWA), `api` (REST and WebSocket), `worker` (generators, slicers, transports). The job queue lives in the same SQLite database as everything else. The `redis` service starts only for an old install's first start after [the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue), so the worker can move that queue's jobs to SQLite. Durable data lives in SQLite under `./data`; see [DATA-MODEL.md](DATA-MODEL.md).

## First run

1. Clone the repository with its submodule. `./scad` holds the gridfinity library the worker renders bins with:

   ```sh
   git clone --recurse-submodules https://github.com/OnlyOneByte/Conveyor.git
   cd Conveyor
   ```

   In a clone made without `--recurse-submodules`, run `git submodule update --init` once. Without it every gridfinity job fails at the generator stage with `the gridfinity library is missing at …`.

2. Copy the example environment file:

   ```sh
   cp .env.example .env
   ```

3. Set a password and a signing secret in `.env`:

   ```sh
   CONVEYOR_PASSWORD='choose-a-long-passphrase'
   CONVEYOR_AUTH_SECRET='paste-the-output-of-openssl-rand-hex-32'
   ```

   Generate the secret with `openssl rand -hex 32` and paste the output; `.env` does not run commands.

   - `CONVEYOR_PASSWORD` must be 12 to 512 characters. 512 is also the longest password the login form accepts.
   - `CONVEYOR_AUTH_SECRET` must be at least 32 characters, not counting leading or trailing whitespace. Keep it the same across restarts: it signs session cookies, so changing it logs everyone out. Changing `CONVEYOR_PASSWORD` logs everyone out too, and **Log out** ends that session on the server, not just in the browser. It also closes the live job updates that session had open (WebSocket close code `4401`), as does the session expiring; other sessions keep theirs.
   - Wrap each value in single quotes. Compose interpolates `$` in unquoted and double-quoted `.env` values, so `pa$$w$ord` would reach the API as `pa$w`: `$$` becomes `$` and `$ord` becomes an empty variable. Inside single quotes every character is literal. A value that itself contains a single quote cannot be single-quoted; pick another value.

4. Start the stack and wait until every service is healthy:

   ```sh
   docker compose up -d --build --wait
   ```

   `--wait` returns once the api and web pass their health checks. If it fails, `docker compose ps` shows which service is not healthy and `docker compose logs <service>` says why: an api missing `CONVEYOR_PASSWORD` exits at once and Compose keeps restarting it (`docker compose ps` shows it `restarting`), and `docker compose logs api` names the variable.

5. Open <https://localhost> on the host machine and sign in with `CONVEYOR_PASSWORD`. Caddy serves `localhost` with its internal CA, so the browser asks you to trust the certificate once.

6. Add your printer. A new install starts with the bundled slicer profiles and no printers, so Make and Printers both offer **Add a printer**. An install that already has printers keeps them.

Keep `.env` out of version control. It is already in `.gitignore`.

## Authentication is on by default

The API refuses to start when `CONVEYOR_PASSWORD` or `CONVEYOR_AUTH_SECRET` is missing, and exits with an error that names the missing variable. Check it with:

```sh
docker compose logs api
```

### Running without a login

On a network you fully trust, you can turn authentication off:

```sh
CONVEYOR_AUTH=disabled
```

The API then starts with no login and prints a warning at every boot. Anyone who can reach it can start prints on your printers, read and edit printer and profile settings, and make the server call printer addresses. Do not combine `CONVEYOR_AUTH=disabled` with a published port that is reachable from outside your network.

`CONVEYOR_AUTH` accepts `enabled` (the default when unset) or `disabled`. Any other value stops the API at startup.

### Failed logins and the client address

After 5 wrong passwords from one client within a minute, the login answers `429 Too Many Requests` until that minute has passed, even for the right password. A successful login clears the count. Each IPv6 address counts on its own, as an IPv4 one does: on a home LAN every device shares one /64, so a guest's wrong passwords must not lock out your laptop. A guesser rotating through addresses is still held by the overall limit below.

There is also an overall limit: after 100 wrong passwords within a minute from all clients together, every login answers `429` until that minute has passed. That stops a guesser spread over many addresses, such as the many /64s of one IPv6 /48. The trade-off: anyone who can reach the login can spend those 100 failures on purpose, and while the limit lasts nobody can sign in, you included, for up to a minute at a time. Anyone already signed in keeps working, so keep a signed-in browser if the API is reachable from places you don't trust.

### Requests from other sites

The API answers only to the host names it knows. A request whose `Host` isn't one of them gets `421` with an error that names `CONVEYOR_ALLOWED_HOSTS`, whatever its path or method, `/health` included. That stops DNS rebinding: a web page whose own name is pointed at your API's address sends its own name as `Host`, and is refused. The names it knows are `localhost`, `127.0.0.1` and `[::1]`, plus `CONVEYOR_DOMAIN` (the name Caddy serves; Compose passes it to the API) and any names in `CONVEYOR_ALLOWED_HOSTS`, a comma-separated list of host names or IP addresses. A port, an `http://` or `https://` prefix, a trailing dot or the case doesn't matter, and names may contain `_`. `*.example.com` allows any name with at least one label in front, such as `printer.example.com`, but not `example.com` itself. A wildcard's zone must belong to you alone, because anyone who can get a name in it can point that name at your API. The API refuses to start on a wildcard over a zone it knows to be public or shared, such as `*.com`, `*.co.uk`, a dynamic-DNS zone like `*.duckdns.org`, or a tunnel zone like `*.ngrok.app`. That list catches common cases but isn't complete, so the rule is still yours to keep. Use `*.yourname.duckdns.org`, or list the names. Private single-label zones nobody can register in, `*.lan`, `*.local` and `*.internal`, are allowed, and so is `*.home.arpa`. A `CONVEYOR_DOMAIN` of `:80` or `:443` (Caddy's "any host") adds no name, so the API then answers only to the loopback names and what `CONVEYOR_ALLOWED_HOSTS` lists. An entry that is none of these (a path, userinfo) stops the API at startup with a message naming the variable.

**Breaking change.** Before this, the API answered to any `Host`. Now any other name gets `421`, and that breaks these setups until you list their names in `CONVEYOR_ALLOWED_HOSTS`:

- the API reached directly by a LAN IP address or a name, outside Compose (`CONVEYOR_HOST=0.0.0.0` with `http://192.168.1.40:3000`, say);
- your own reverse proxy in front of the API, serving a name other than `CONVEYOR_DOMAIN`;
- the API reached as `0.0.0.0:3000`, which is never allowed: use `127.0.0.1` or list the real name;
- the dev server opened from a phone or another machine on a `CONVEYOR_DEV_ALLOWED_HOSTS` address.

For example `CONVEYOR_ALLOWED_HOSTS=192.168.1.40,printer.lan`. Compose with Caddy, the Vite dev server (`bun run dev` in `packages/web`) on `localhost`, and the Compose healthcheck need nothing.

The API also refuses a `POST`, `PUT`, `PATCH` or `DELETE` that a browser sends from another site, with `403 cross-origin request refused`, whether auth is on or off. With auth on, it is refused even when the browser has a session; that covers another app on the same host or on a sibling subdomain, which `SameSite=Strict` lets through. With `CONVEYOR_AUTH=disabled` it matters most: there is no login to stop a web page you visit from starting prints or changing printers on your network, and this check is what stops it. A request is from its own site when its `Origin` has the same host and port as the `Host` header the API receives. Caddy and the Vite dev server both pass the browser's `Host` through, so this works behind Caddy and with the Vite dev server. A proxy you put in front instead must do the same. A request with no `Origin`, such as `curl`, is let through (to the login check, with auth on), unless its `Sec-Fetch-Site` says it came from another site. The job status WebSockets are checked the same way, though they open with a `GET`, so another site can't read job status even with auth off. Only an `http` or `https` `Origin` can match.

The API tells clients apart by the address that connected to it, and trusts an `X-Forwarded-For` header only from the proxies in `CONVEYOR_TRUSTED_PROXIES`: a comma-separated list of IP addresses or CIDRs. An entry that is not one stops the API at startup. Unset, nothing is trusted, so a forged header gets no budget of its own.

Compose gives Caddy the fixed address `172.31.250.2` on a fixed network, `172.31.250.0/24`, and sets `CONVEYOR_TRUSTED_PROXIES=172.31.250.2` for the API, so each client behind Caddy gets its own count. The network's `ip_range`, `172.31.250.128/25`, keeps the addresses Docker hands the other containers above `.128`, so none of them can take Caddy's. If that network collides with one of yours, change the subnet, the `ip_range`, Caddy's `ipv4_address` and `CONVEYOR_TRUSTED_PROXIES` together in `docker-compose.yml`, keeping Caddy's address inside the subnet but outside the range.

An install from v0.1.4 or earlier must run `docker compose down` once before `docker compose up -d`, because those releases had no fixed network and Docker cannot change the subnet of a network that already exists, so `up` alone fails on the old network. `down` keeps your data, because named volumes and `./data` stay; do not add `-v`, which deletes the volumes. [Upgrading from v0.1.x](#upgrading-from-v01x) has this step in order.

On some hosts Docker's userland proxy hands Caddy the Docker gateway's address instead of the client's. Every client then shares one count again, so a stranger's wrong guesses can lock you out for up to a minute. Check `docker compose logs caddy`: if every request shows the same remote address, turn the userland proxy off (`"userland-proxy": false` in Docker's `daemon.json`).

## Network exposure

Caddy publishes ports 80 and 443 on `127.0.0.1` by default, so a fresh install is reachable only from the host machine.

To expose Conveyor deliberately, set `CONVEYOR_BIND` in `.env` to the host address that should accept connections:

| Goal | Setting |
| --- | --- |
| This machine only (default) | `CONVEYOR_BIND=127.0.0.1` |
| One LAN interface | `CONVEYOR_BIND=192.168.1.20` (the host's LAN address) |
| One IPv6 interface | `CONVEYOR_BIND=[fd00::20]` (in square brackets) |
| Every IPv4 interface | `CONVEYOR_BIND=0.0.0.0` |

Write an IPv6 address in square brackets. The published port reads as `<host>:<port>:<container port>`, and brackets keep the address's own colons apart from those separators. It is the form Docker documents for IPv6 port publishing.

Then recreate the proxy:

```sh
docker compose up -d caddy
```

Before you expose Conveyor beyond the host:

- Keep authentication on and use a strong `CONVEYOR_PASSWORD`.
- Set `CONVEYOR_DOMAIN` to the name clients use (see [The name Caddy serves](#the-name-caddy-serves)). The `Caddyfile` reads it, so you never edit that tracked file.
- Do not forward ports to the internet unless you need remote access. A VPN such as WireGuard or Tailscale is a safer way to reach a home install.

`CONVEYOR_BIND` decides who can connect; `CONVEYOR_DOMAIN` only decides which name and certificate Caddy answers with. Changing the domain never publishes anything.

### The name Caddy serves

`CONVEYOR_DOMAIN` in `.env` is the site address in the `Caddyfile`. Compose passes it to Caddy, and unset or empty means `localhost`. After changing it, run `docker compose up -d caddy`. Caddy then serves only that name: `https://localhost` on the host stops answering (the TLS handshake fails), so use the new name on the host too.

Which certificate Caddy uses depends on the name:

| `CONVEYOR_DOMAIN` | Certificate |
| --- | --- |
| `localhost` (default) | Caddy's local CA |
| A LAN IP address, such as `192.168.1.20` | Caddy's local CA |
| A name under `home.arpa` or `internal`, such as `conveyor.home.arpa` | Caddy's local CA |
| A public domain you own, such as `conveyor.example.com` | Let's Encrypt, once ports 80 and 443 are reachable from the internet |

Do not use a made-up suffix such as `.lan` or `.home`: Caddy treats it as public, asks Let's Encrypt for it and fails. A `home.arpa` name needs a DNS record on your router or DNS server pointing at the host.

Once the name is not `localhost`, Caddy also sends `Strict-Transport-Security: max-age=31536000`; on `localhost` it doesn't, so a browser never pins HTTPS for every other local app. On every response it sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`.

### HTTPS on the LAN: trusting Caddy's local CA

Phones and other computers on the LAN don't trust Caddy's local CA until you install its root certificate on them. The PWA needs a trusted certificate to install and to work offline.

1. Set `CONVEYOR_BIND` to the host's LAN address and `CONVEYOR_DOMAIN` to that address or a `home.arpa` name, then run `docker compose up -d caddy`.
2. Copy the root certificate out of the `caddy_data` volume:

   ```sh
   docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./conveyor-root.crt
   ```

3. Install it on each device:
   - **iOS / iPadOS:** send the file to the device (AirDrop or mail), open it, install the profile in **Settings → General → VPN & Device Management**, then turn it on in **Settings → General → About → Certificate Trust Settings**.
   - **Android:** **Settings → Security → More security settings → Encryption & credentials → Install a certificate → CA certificate**, and pick the file. The menu names vary by maker.
   - **macOS:** open it in Keychain Access, add it to the **System** keychain and set it to **Always Trust**.
   - **Windows:** open it, **Install Certificate → Local Machine → Trusted Root Certification Authorities**.

The root certificate is valid for 10 years and stays the same as long as the `caddy_data` volume is kept, so back that volume up too ([Backup and restore](#backup-and-restore)). A device that trusts it accepts any certificate this CA signs, for any name, so keep the volume and its backups private.

## Environment reference

| Variable | Default | Purpose |
| --- | --- | --- |
| `CONVEYOR_PASSWORD` | none, required | Shared login password, 12 to 512 characters. |
| `CONVEYOR_AUTH_SECRET` | none, required | HMAC key for session cookies, 32 characters or more after trimming whitespace. |
| `CONVEYOR_SECRETS_KEY` | unset: generated into `./data/secrets.key` | Key that encrypts printer secrets, 32 bytes in base64 (`openssl rand -base64 32`). |
| `CONVEYOR_AUTH` | `enabled` | Set to `disabled` to run without a login. |
| `CONVEYOR_BIND` | `127.0.0.1` | Host address Caddy publishes ports 80 and 443 on. |
| `CONVEYOR_DOMAIN` | `localhost` | Name Caddy serves and gets a certificate for ([The name Caddy serves](#the-name-caddy-serves)). Unset or empty means `localhost`. |
| `CONVEYOR_TRUSTED_PROXIES` | none (compose: `172.31.250.2`) | Proxies whose `X-Forwarded-For` the API trusts, as IPs or CIDRs. |
| `CONVEYOR_ALLOWED_HOSTS` | none | More host names or IP addresses the API answers to, comma-separated, `*.example.com` for names under a domain, on top of `localhost`, `127.0.0.1`, `[::1]` and `CONVEYOR_DOMAIN`. Any other `Host` gets `421`. See [Requests from other sites](#requests-from-other-sites). |
| `CONVEYOR_UPLOADS_MAX_BYTES` | none (no cap) | The most the uploads folder may hold, in whole bytes from `1` to 1 PiB: the uploads the API has stored plus those it is still receiving, so the folder never passes it on disk, even with uploads running at once. Only files the API wrote count. An upload that would pass it gets `507 Insufficient Storage` and is not kept; retention removes uploads older than `CONVEYOR_RETENTION_DAYS`, which makes room again. Any other value stops the API at startup. |
| `CONVEYOR_HOST` | `127.0.0.1` (the api image sets `0.0.0.0`) | Address the api listens on. Outside Docker it stays on loopback unless you set it. |
| `CONVEYOR_SESSION_TTL_MS` | `43200000` (12 hours) | How long a login session lasts, in whole milliseconds, at least `1000`. Blank means the default. Any other value (`12h`, `1e6`, `0x10000`) stops the API at startup, naming the variable. Read only outside Compose: `docker-compose.yml` doesn't pass it to the api. |
| `CONVEYOR_COOKIE_INSECURE` | unset | `1` drops the cookie's `Secure` flag, for local development over plain HTTP only. Read only outside Compose: `docker-compose.yml` doesn't pass it to the api. |
| `CONVEYOR_QUEUE` | `sqlite` | Job queue. `sqlite`, in the database, is the only one ([design](design/sqlite-queue.md)); leave it unset. `redis` stops the api and the worker at startup with "CONVEYOR_QUEUE=redis is no longer supported: the Redis queue was retired, and SQLite is the only job queue. …", and any other value with `CONVEYOR_QUEUE must be sqlite, got <value>`. Compose passes it to both the api and the worker. |
| `REDIS_URL` | compose: `redis://redis:6379` | Read only by the worker, once: on its first start of [the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue), an install that ran the Redis queue reads it there and moves its jobs to SQLite. After that first start the worker never reads Redis again, even with `REDIS_URL` set. The api doesn't read it. |
| `COMPOSE_PROFILES=redis` | unset | Starts the `redis` service with every `docker compose` command. Needed only for that first start of an install that ran the Redis queue, then removed from `.env` ([the upgrade](#upgrading-to-the-release-that-retires-the-redis-queue)). |
| `WORKER_CONCURRENCY` | `2` | Jobs one worker runs at once. Compose passes it to the worker. Unset or empty uses the default; any other value must be a positive whole number in decimal digits, or the worker stops at startup naming the variable. |
| `CONVEYOR_WORKER_ID` | the host name (in Compose, the container's) | Name the worker reports in `/health`'s `workers` list. Set it to tell several workers apart. Compose passes it to the worker. |
| `MAX_UPLOAD_BYTES` | `104857600` (100 MiB) | Largest file the API accepts in one upload; a bigger one gets `413`. Compose passes it to the api. Unset or empty uses the default; any other value must be a positive whole number, or the api stops at startup naming the variable. |
| `UPLOAD_TIMEOUT_MS` | 60 s plus 1 s per 64 KiB of `MAX_UPLOAD_BYTES` (`1660000` for the default) | Longest one upload to the API may take before it gets `408`. Compose passes it to the api. Same rules as `MAX_UPLOAD_BYTES`. |
| `UPLOAD_IDLE_TIMEOUT_MS` | `30000` | Longest an upload to the API may go without sending a byte before it gets `408`. Compose passes it to the api. Same rules as `MAX_UPLOAD_BYTES`. |
| `CONVEYOR_UPLOAD_TIMEOUT_MS` | `600000` (10 minutes) | Longest the worker waits for one g-code upload to a printer before failing the job. 10 minutes covers about 600 MB at 1 MB/s, or about 180 MB at 300 KB/s. Raise it for very large prints on slow printers. Compose passes it to the worker; an unset or empty value uses the default. Any other value must be a positive integer of milliseconds: one that isn't, such as `0` or `soon`, fails each job's upload at the transport stage, naming the variable, rather than falling back to the default. |
| `CONVEYOR_ENGINE_TIMEOUT_MS` | `3600000` (1 hour) | Longest one engine run may take: a slicer (Orca, PrusaSlicer) or a generator. When it runs longer, the worker stops it and everything it started, and fails the job at that stage with "… ran longer than N ms (CONVEYOR_ENGINE_TIMEOUT_MS) and was stopped". Raise it if very large models take longer than an hour to slice. Compose passes it to the worker. Unset or empty uses the default; any other value must be a whole number of milliseconds from `1` to `2147483647` (about 24 days), or the worker stops at startup naming the variable. |
| `CONVEYOR_PRINTER_KEEP_FILES` | `5` | How many of Conveyor's own g-code files each printer keeps ([Disk retention](#disk-retention)). The default keeps the last 5 prints, so a recent one can be printed again from the printer's screen; `1` keeps only the last. `0` keeps no earlier job's file; the file the printer still has loaded is spared, and Klipper keeps a finished print's file loaded, so on Moonraker it goes at the next job's cleanup rather than at once. Compose passes it to the worker. Unset or empty uses the default; any other value must be written in decimal digits only (`0x10`, `1e3` and `+5` are refused), or the worker stops at startup naming the variable. |
| `PRINTER_ADDRESS_ALLOW` | none | Hosts and CIDRs the api and worker may reach even though they fall in a refused range ([Printer addresses](#printer-addresses)), separated by commas or spaces, for example `169.254.10.0/24, printer.example`. An entry that isn't a valid CIDR stops the api at startup and fails a job's transport stage, naming the variable. |
| `MOONRAKER_START_TIMEOUT_MS` | `30000` | Longest the worker waits for Moonraker to answer the print start. Unset or empty uses the default; any other value must be a whole number above 0, or the job's transport stage fails naming the variable. |
| `ELEGOO_START_TIMEOUT_MS` | `30000` | Longest the worker waits for an Elegoo printer to acknowledge the print start. The printer checks the file before it answers, so raise it if large files fail with "elegoo START_PRINT was sent but not acknowledged". Other Elegoo commands keep their 15 s wait. Unset or empty uses the default; any other value must be written in decimal digits only, from `1` to `600000` (10 minutes), or the worker stops at startup naming the variable. `0x10`, `1e3`, `+500` and anything above 10 minutes are refused. |
| `ELEGOO_STATUS_TIMEOUT_MS` | `600000` (10 minutes) | Longest the worker waits between print status reports from an Elegoo printer before it fails the job. It is an idle limit, not a limit on the whole print. Compose passes it to the worker. Unset or empty uses the default; any other value must be written in decimal digits only, from `1` to `86400000` (24 hours), or the worker stops at startup naming the variable. |
| `ELEGOO_WS_PORT` | `3030` | Port the worker uses for an Elegoo printer's WebSocket and uploads when the printer's address has no port. Compose passes it to the worker. Unset or empty uses the default; any other value must be written in decimal digits only, from `1` to `65535`, or the worker stops at startup naming the variable. |
| `MOONRAKER_API_KEY` | none | Read once, on the worker's first start of the release that retires it: the worker saves it, encrypted, as the API key of each Moonraker printer with no key of its own, and never reads it again. Save keys on each printer in Settings instead ([Upgrading to the release that retires MOONRAKER_API_KEY](#upgrading-to-the-release-that-retires-moonraker_api_key)). Compose passes it to the worker. |
| `MOONRAKER_STATUS_TIMEOUT_MS` | `30000` | Longest the worker waits for one Moonraker status reply. Unset or empty uses the default; any other value must be a whole number above 0, or the job's transport stage fails naming the variable. |
| `CONVEYOR_RETENTION_DAYS` | `30` | Days the worker keeps a finished job's folder (its STL and g-code downloads) and an upload no queued or running job uses ([Disk retention](#disk-retention)). `0` keeps everything. Compose passes it to the api and the worker. Unset or empty uses the default; any other value must be a whole number, or the api and worker stop at startup naming the variable. |
| `MOONRAKER_STATUS_FAILURES` | `5` | Status polls in a row that may fail (a timeout, a refused connection, an error reply, or a reply whose body can't be read) before the worker gives up on a running print. A successful poll resets the count. Same rules as above. |
| `MOONRAKER_POLL_MS` | `2000` | Time between Moonraker status polls during a print. Same rules as above. Read only outside Compose: `docker-compose.yml` doesn't pass it to the worker. |

## Printer addresses

Conveyor connects only where a self-hosted printer can be:

| Address | Result |
| --- | --- |
| Private LAN ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fd00::/8`), `.local` names, public names | Allowed |
| Loopback (`localhost`, `127.0.0.0/8`, `::1`), for a printer proxy on the same host | Allowed. The api logs the printers that use it once at startup |
| The documented forms: `host:port`, `http(s)://…`, `//host/path`, `user:pass@host[/path]` | Allowed; the host inside them is what gets checked. A `user:pass@` is saved encrypted with the printer's other secrets, so Settings and backups of `conveyor.db` show the address without it. To remove it, clear the printer's saved secrets |
| Link-local `169.254.0.0/16` (including `169.254.169.254`) and `fe80::/10`, the AWS (`fd00:ec2::254`), Google Cloud (`fd20:ce::254`, `metadata.google.internal`) and Alibaba (`100.100.100.200`) metadata addresses, and any of these embedded in an IPv6 address (`::ffff:a.b.c.d`, NAT64 `64:ff9b::a.b.c.d` and the local-use `64:ff9b:1::/48`, IPv4-compatible `::a.b.c.d`) | Refused |
| A name that doesn't resolve, or resolves to no address | Refused with `Conveyor couldn't resolve <name>`, since where it points can't be checked. Add the name to `PRINTER_ADDRESS_ALLOW` to save a printer whose name only resolves on the worker's network. During a Moonraker print, a name that stops resolving counts as one failed status poll (`MOONRAKER_STATUS_FAILURES`), so a DNS hiccup doesn't fail a print that is still running; a name that resolves to a refused address fails it at once |

The host is read with the same URL parser `fetch` and `WebSocket` use, so hex, decimal and octal forms such as `0xA9FEA9FE` are checked as the address they really are. It is checked when a printer is saved, before the reachability check, and before every request the worker sends to the printer: each Moonraker upload, status poll and cancel, and each Elegoo connection. A status socket that reconnects mid-print reuses the address checked when the status stream opened. A name is resolved and every address it resolves to is checked, so a name that points at a metadata address is refused too, including one that changes what it resolves to after it was saved. Conveyor doesn't follow redirects from a printer: a `3xx` reply fails the request, naming where it pointed.

Two more rules keep the check and the connection about the same place:
- **Schemes:** a printer address uses no scheme, or `http`, `https`, `ws` or `wss`. Any other scheme (`x://`, `ftp://`, `file://`) is refused when the printer is saved and before any connection, because with an unknown scheme the URL parser reads the host differently than the transports do.
- **The checked address is the one used:** for plain `http` and `ws`, the connection goes to the IP the check resolved and approved, not to the name again. A name that changes what it resolves to between the check and the connection (DNS rebinding) can't send a request somewhere else.
  - **Moonraker:** plain `http` requests go to the checked IP and keep the name in the `Host` header, so a reverse proxy in front of Moonraker still routes them. Moonraker takes only `http` and `https`; a `ws://` or `wss://` Moonraker address is refused with a message saying so.
  - **Elegoo:** it always connects `ws://` (and uploads over `http://`) to the checked IP, whatever scheme the saved address has.
  - **The reachability check:** it opens its TCP connection to the checked IP.
  - **A DNS answer with an IPv6 zone id** (`fe80::1%eth0`) is refused, and a connection never falls back to the name if the IP can't be used.
  - **An address the check can't read** is refused with the reason, rather than passed on unchecked.

**What still resolves the name again:** Moonraker `https` addresses, and names allowed by name in `PRINTER_ADDRESS_ALLOW` (those aren't checked, so there is no IP to keep). For `https`, the TLS certificate check binds the connection to the name, so a rebound name only reaches a host that holds a valid certificate for it.
- **Self-signed `https` printers:** Conveyor verifies certificates, so a self-signed one fails with `self signed certificate`. Give the api and the worker the printer's certificate (or the CA that signed it) with `NODE_EXTRA_CA_CERTS=/path/to/printer-ca.pem`.
- **Don't set `NODE_TLS_REJECT_UNAUTHORIZED=0`:** it turns off the certificate check for every connection, and with it the only thing that binds an `https` printer to its name.
- **Plain `http` instead:** on a trusted LAN, a plain `http://` Moonraker address is pinned to the checked IP and needs no certificate.

A refused address gets a plain error, for example `Conveyor won't connect to 169.254.169.254: it is a link-local address, where cloud metadata services listen, not a printer on your network. If it really is your printer, add 169.254.169.254 to PRINTER_ADDRESS_ALLOW.` Saving answers `400` with it, and a job fails at the transport stage with it. To let a printer through, set `PRINTER_ADDRESS_ALLOW` on both the api and the worker (compose passes it to both).

## Disk retention

The worker removes what a finished job no longer needs, so `./data` doesn't grow with every print. It checks every hour, starting an hour after the worker starts, so a worker that keeps restarting never removes anything.

| What | Removed when |
| --- | --- |
| A job's folder, `./data/<jobId>/` (model and g-code downloads) | The job is done, failed or canceled and its history row hasn't changed for `CONVEYOR_RETENTION_DAYS` (30 days by default). The job page then says "Files removed after 30 days." in place of the download buttons, and the download links answer `410`; its history stays |
| An upload, `./data/uploads/<uploadId>.stl` | It is older than `CONVEYOR_RETENTION_DAYS` (30 days by default) and no queued or running job uses it. Retrying a failed upload job after that needs the file uploaded again |
| An unfinished upload write, `./data/uploads/<uploadId>.stl.part` | Its last write is more than an hour old (`ABANDONED_PART_AGE_MS` in `packages/worker/src/retention.ts`). The api writes the whole body to this file and renames it to `<uploadId>.stl` within seconds, so only a crash mid-write leaves one. Its age is measured on the reaper clock below, but never more than 24 hours behind the system clock (`PART_CLOCK_MAX_LAG_MS`). So after a long outage an abandoned write goes within a day, and a write in flight survives a system clock that jumps ahead by up to 24 hours. The very first run, with no stored reaper clock yet, removes no `.part` files at all; the next run catches up. Otherwise a jump of more than 25 hours can cut that one write short; the upload then fails with a 500 and can be sent again. Job folders and finished uploads keep the uncapped reaper clock, so a wrong system clock still never deletes them early. It is not counted from the first run, but nothing is removed while `CONVEYOR_RETENTION_DAYS` is `0` |

**Busy printers are refused.** Just before uploading, the worker asks the printer once whether it is free. If it is printing, paused, in error, or doesn't answer, the job fails with a plain note and nothing is uploaded. The check runs once, so it is not a lock. That's enough, because Conveyor itself never sends two jobs to one printer at once.

**Conveyor removes its old files from the printer.** Each job uploads its g-code as `conveyor-<jobId>.gcode`, so two jobs never share a file. Once a print settles (done, failed, or canceled on the printer itself), and while the worker still holds the printer, it lists the printer's files and deletes its own older ones, keeping the last `CONVEYOR_PRINTER_KEEP_FILES` (5 by default). Only jobs that got as far as the printer count; one that failed while slicing never put a file there.

- **Only Conveyor's files:** a file is deleted only if its whole name is `conveyor-` followed by letters, digits, `-` or `_`, then `.gcode`, in the printer's top folder (Moonraker's `gcodes` root, Elegoo's `/local`). Your own files and folders are never touched. Anything with that name counts as Conveyor's, though: a `conveyor-*.gcode` you copied there by hand or queued in Moonraker's own job queue, or one a second Conveyor install sent to the same printer, can be deleted.
- **Never the one printing:** the worker asks the printer what it has loaded first, and spares that file. If it can't tell, because the printer doesn't answer or says it's printing without naming a file, it deletes nothing.
- **Left for later:** a job canceled in Conveyor, a job refused before it started, and one whose start the printer never answered (which puts the printer on hold) delete nothing. Their files can't pile up: a canceled or failed print that reached the printer takes one of the kept places, and a later job's cleanup deletes its file once it falls out of the last `CONVEYOR_PRINTER_KEEP_FILES`.
- **Failures don't fail the job:** a cleanup that can't finish is logged in the worker log, and the next job tries again.

**Counted from the first run.** The worker records in the database when retention first ran (`retention:started_at` in the `meta` table). An item's age is counted from whichever is later: when the job finished or the upload was made, or that first run. So nothing that already existed when the worker first ran retention is removed until `CONVEYOR_RETENTION_DAYS` after that. Ages are measured against a reaper clock kept in the same table. It never moves back, never passes the system clock, and moves only as fast as the running worker has itself measured with a monotonic timer, so a wrong system clock, a crash loop or a second worker can't bring deletion forward; after an outage it resumes from where it stopped, which only delays deletion. If the stored reaper clock is ahead of the system clock (an edited database, a clock that was set years ahead), that run removes nothing, logs it, and resets the reaper clock and the first-run time to now, so the 30-day count starts again. A stored reaper clock that is missing or unreadable is treated the same way, as a first run.

A job that isn't finished is never touched, and neither is anything the reaper didn't create: it only removes folders named by a job id and files named `<uploadId>.stl`, directly inside `./data` and `./data/uploads`, and never follows a symlink. If the worker stops partway through, the next run finishes the job. If the queue can't be read, that run removes nothing. `CONVEYOR_RETENTION_DAYS=0` turns the reaper off.

## Health checks, logs and stopping

Compose checks the `api` (`GET /health`) and `web` (`GET /`) every 10 seconds from inside each container. `docker compose ps` shows them `healthy` or `unhealthy`, and `docker compose up -d --wait` waits for both. `web` starts once the api is healthy, and Caddy once both are, so Caddy never answers `502` while the stack boots. An api that can't start, such as one missing `CONVEYOR_PASSWORD`, never turns healthy, and `docker compose logs api` names the problem.

`GET /health` only says the api is running. For the whole stack, sign in and open `https://<your Conveyor address>/api/health/deep`. Without a session it answers `401`. It reports:

Every check has a `state` and a `says` line in plain words, such as "The uploads folder takes new files." or "Worker printer-room last checked in 3 min ago, so it has probably stopped.". The top-level `says` names the first problem, or reads "Conveyor is ready to print.".

| Field | Values | Means |
| --- | --- | --- |
| `status` | `ok`, `degraded`, `down` | `down` (HTTP `503`) when the database doesn't answer. `degraded` (HTTP `200`) when no worker has checked in, no running worker has OpenSCAD and a slicer, any worker has stopped checking in, or the uploads folder can't take a file |
| `db` | `ok`, `down` | the api ran `SELECT 1` on the database |
| `uploads` | `ok`, `down` | the api wrote and removed a small `.health-<id>` file in the uploads folder just now. Each check first removes any such file over a minute old, which only an api that crashed mid-check leaves behind |
| `workers` | one entry per worker: `id`, `state` (`ok`, `down`), `lastSeenSecondsAgo`, `engines` | each worker writes its own heartbeat to the database every 15 seconds, under `CONVEYOR_WORKER_ID` or else its host name (the container ID in Compose). Two workers run outside containers on the same machine share a host name, so give each its own `CONVEYOR_WORKER_ID`, or they overwrite one heartbeat. The api compares each heartbeat with its own clock, so the api and the workers must share one clock: run them on the same host, as Compose does, or keep their clocks in sync. A worker is `down` once its last heartbeat is over 45 seconds old, or dated more than 5 seconds in the future (a clock that was set back after it wrote); a running worker reads right again at its next heartbeat. A worker that stops cleanly, as on `docker compose up` after an upgrade, removes itself from the list; one that died drops off after a day without a heartbeat |
| `engines` | `openscad`, `orca`, `prusa`: `ok`, `missing`, `stub` | whether that worker found each engine's binary (`OPENSCAD_BIN`, `ORCA_BIN`, `PRUSA_BIN`) at its last heartbeat. `stub` with `CONVEYOR_ENGINE_STUB=1` |

The report carries only these states and lines, never an error message, path or address. A failed check is logged by the api (`docker compose logs api`) with its error.

The worker logs one JSON line each time a job enters a stage, and one when the job ends:

```json
{"time":"2026-11-25T10:00:03.120Z","level":"error","event":"settled","jobId":"…","outcome":"failed","stage":"slicer","durationMs":4810,"stages":[{"stage":"generator","durationMs":2210},{"stage":"slicer","durationMs":2600}],"reason":"orca-slicer exited 1: …"}
```

`outcome` is `done`, `canceled`, `failed` or `lease lost`, and `level` is `error` for the last two. `reason` is the failure reason the job page shows; for an engine that exits with an error, it ends with the last 500 characters of what the engine wrote to stderr. Every other worker line is JSON too, with the same `time` and `level` fields, `"service":"worker"`, and the `jobId` of the job it is about. To follow one job: `docker compose logs worker | grep '"jobId":"<id>"'`. The api logs `job queued` and `job cancel requested` with the same `jobId`, so `docker compose logs api worker | grep '"jobId":"<id>"'` follows a job through both.

**Engine log.** Each job's OpenSCAD and slicer runs write everything they print, stdout and stderr, to `./data/<jobId>/engine.log`. The whole file, every run of the job together, stops at 4 MiB with a line saying it was cut off. Each run starts with the command line and ends with its exit code. If the file can't be written, the job still runs and the worker logs one warning. Once the job has settled, the job page offers it under **Files** as **Engine log** and `GET /api/jobs/<id>/artifact/log` downloads it; while the job runs, that route answers `404`. It goes with the job's folder after `CONVEYOR_RETENTION_DAYS`.

**Metrics.** `GET /api/metrics` answers in the Prometheus text format. It is behind the same sign-in as the rest of the api, so a scraper needs a session cookie, or the stack needs `CONVEYOR_AUTH=disabled` on a network only you can reach. It carries only counts and timings, never a job id, file, printer, profile or error message:

| Metric | Type | Means |
| --- | --- | --- |
| `conveyor_jobs_finished_total{state}` | counter | jobs in history that ended `done`, `failed` or `canceled` |
| `conveyor_job_failures_total{stage}` | counter | failed jobs by the stage they failed in, or `unknown` |
| `conveyor_jobs_live{state}` | gauge | jobs queued or running now, by Conveyor's state (`queued`, `slicing`, …) |
| `conveyor_workers_up` | gauge | workers whose heartbeat is fresh, as `/api/health/deep` judges it |
| `conveyor_recent_stage_duration_seconds{stage,percentile}` | gauge | the median (`50`) and 95th percentile (`95`) of each stage's time over the last 500 done jobs. It is a moving window, so graph it as it is and never `rate()` it |
| `conveyor_recent_stage_samples{stage}` | gauge | how many of those jobs timed that stage |

It answers `503` when the job queue can't be counted.

Every service logs through Docker's `json-file` driver capped at 3 files of 10 MB, so logs can't fill a small SD card. `docker compose logs <service>` reads them.

`docker compose stop` and `docker compose down` send SIGTERM. The api then stops taking requests, tells every open job page "server restarting" (WebSocket close code `1012`, so the page knows to reconnect and doesn't treat it as the job finishing), and exits within about a second. If it has not finished closing after 3 seconds, it exits anyway. The `web` container also stops in under a second. The `worker` stops taking jobs and releases the ones it is running. A job still modelling or slicing goes back to the queue and runs again on the next start. A g-code upload under way is left to finish, for up to the worker's 60 s grace period (`stop_grace_period`). A job already printing is left on the printer, and the next worker watches it to the end without sending the file again. An upload that outlasts the grace period is killed, and the job is then failed and its printer held ([Releasing a held printer](#releasing-a-held-printer)). So the whole stack stops in about 3 seconds when idle, and in up to a minute during an upload.

## Printer secrets and backups

Printer credentials (Moonraker API keys, Elegoo mainboard ids, and the `user:pass@` of a printer address) are encrypted in the database with AES-256-GCM. With `CONVEYOR_SECRETS_KEY` unset, the first start writes a random key to `./data/secrets.key` (readable only by its owner), and the api and worker both use it, so an existing install needs no manual step. The first start also encrypts any credentials already stored, once.

To keep the key out of the data volume, set it in `.env` instead:

```sh
CONVEYOR_SECRETS_KEY='paste-the-output-of-openssl-rand-base64-32'
```

To move an install that already generated a key, paste the contents of `./data/secrets.key` into it, then delete the file.

- Back up the key separately from `conveyor.db`. A copy of the database alone does not reveal printer credentials; the database and the key together do. Encryption protects copies and backups of the database, not a host where someone can read both.
- A malformed key, or a key other than the one the database was encrypted with, stops the api and worker at startup with a `[secrets] refusing to start` error. Neither ever prints the key.
- If `secrets.key` is readable or writable by anyone but its owner, both services print a `[secrets]` warning at startup. Fix it with `chmod 600 data/secrets.key`.
- If the key is lost, the stored credentials cannot be recovered. Clear them and enter them again: stop the stack, run `sqlite3 data/conveyor.db "UPDATE printers SET secrets_json = NULL; DELETE FROM meta WHERE key = 'secrets_key_check';"`, start it, and save each printer's credentials again, including any `user:pass@` in its address.

### Upgrading and rolling back

Upgrade the api and the worker together; `docker compose up -d --build` does both. An older worker cannot read encrypted credentials, and an older api writes plaintext that the new worker refuses.

A local `--build` reuses Docker's build cache, including the api's, worker's and web's OS-package layers from your last build. To pick up Debian's security fixes since then, rebuild those layers with `docker compose build --build-arg OS_REFRESH="$(scripts/os-refresh-key.sh)"` from the checkout, then `docker compose up -d`. The key changes only when Debian's package lists for the images' suites change. A fix released earlier the same day rebuilds those layers, and with nothing new the cached ones are kept.

Older images cannot read the encrypted column either: the printer list answers `500`. To go back to a version from before encryption, stop the stack, run the same `sqlite3` command as for a lost key, start the older images, and enter each printer's credentials again. Restoring a `conveyor.db` backup taken before the upgrade works too.

Releases before #870 also lose a printer address's `user:pass@`: the first start after the upgrade moved it into the encrypted secrets, which those releases don't read. After rolling back, enter it in the printer's address again, or restore a backup taken before the upgrade.

## Backup and restore

Before restoring a backup older than `CONVEYOR_RETENTION_DAYS`, set `CONVEYOR_RETENTION_DAYS=0` and restart the worker, then set it back once you've checked the restore: the restored job folders and uploads would otherwise be removed on the worker's next run.

What holds state, and what a backup needs:

| What | Where | Matters because |
| --- | --- | --- |
| The database | `./data/conveyor.db` (with `-wal` and `-shm` beside it while running) | Printers, profiles, job history and logins. Lose it and you set Conveyor up again. |
| The secrets key | `./data/secrets.key`, or `CONVEYOR_SECRETS_KEY` in `.env` | Decrypts printer credentials in the database. Keep it apart from database backups ([Printer secrets](#printer-secrets-and-backups)). |
| `.env` | the checkout | The password, the signing secret and every setting. |
| Uploads and job files | `./data/uploads`, `./data/<job id>/` | Uploaded STLs and each job's model and G-code. A job can be run again without them. |
| The queue | the database | Jobs waiting or running right now. Finished jobs are in the database too. |
| The old Redis queue | the `conveyor_redis_data` volume | Only on an install that ran `CONVEYOR_QUEUE=redis` and hasn't yet started [the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue): the jobs its worker moves to SQLite on that first start. Once they're moved, nothing reads it. |
| Caddy's state | the `conveyor_caddy_data` volume | Its local CA, certificates and Let's Encrypt account. Lose it and every device has to trust a new CA ([HTTPS on the LAN](#https-on-the-lan-trusting-caddys-local-ca)). |

Never copy `conveyor.db` while the stack runs: the database is in WAL mode, so recent writes sit in `conveyor.db-wal` and a plain copy of the main file can be inconsistent.

### Back up the database while it runs

SQLite's `VACUUM INTO` writes a consistent copy of a live database. Run it in the api container, which has `bun` and the database, as the container's own user, then stream the copy out:

```sh
(
  umask 077
  mkdir -p backups
  docker compose exec -T --user 10001:10001 api rm -f /data/backup.db
  docker compose exec -T --user 10001:10001 api sh -c 'umask 077 && bun -e '\''const { Database } = require("bun:sqlite"); new Database("/data/conveyor.db").query("VACUUM INTO ?").run("/data/backup.db")'\'
  docker compose exec -T --user 10001:10001 api cat /data/backup.db > "backups/conveyor-$(date +%F).db"
  docker compose exec -T --user 10001:10001 api rm /data/backup.db
)
```

`umask 077` makes the folder `0700` and the backup `0600`, readable only by you. The `umask 077` inside the container does the same for the temporary `/data/backup.db`, so the full copy is never readable by other users while the backup runs. The parentheses run it in a subshell, so your shell's own umask is left alone. Keep it that way: the database holds the printer credentials, encrypted with the secrets key. Back up `.env` and the secrets key (if you didn't set `CONVEYOR_SECRETS_KEY`) separately, somewhere the database backups are not, the same way: `( umask 077; docker compose exec -T --user 10001:10001 api cat /data/secrets.key > secrets.key.backup )`. `.gitignore` lists `backups/` and `secrets.key.backup`, so neither can be committed by accident; move them out of the checkout to keep them.

### Restore the database

```sh
docker compose stop api worker
docker compose run --rm -T --no-deps --user 10001:10001 --entrypoint sh api \
  -c 'umask 077 && cat > /data/restore.db && rm -f /data/conveyor.db-wal /data/conveyor.db-shm && mv /data/restore.db /data/conveyor.db' \
  < backups/conveyor-2026-11-24.db
docker compose run --rm -T --no-deps --user 10001:10001 --workdir /app/packages/api api bun -e \
  'import { openDb } from "@conveyor/shared/db"; import { cancelRestoredJobs } from "@conveyor/shared/queue"; const ids = cancelRestoredJobs(openDb("/data/conveyor.db")); console.log(`canceled ${ids.length} job(s) the backup had queued`)'
docker compose up -d --wait
```

Use the name of the backup you want. The old `-wal` and `-shm` files must go with the old database: SQLite would apply them to the restored one. The secrets key in use must be the one the backup was encrypted with, or the api and worker refuse to start with `[secrets] refusing to start`.

With the default SQLite queue the queue is in the database, so a backup holds the jobs that were waiting when it was taken. They may have printed since. The `bun -e` step cancels every job in the restored database that hadn't reached a printer, so none prints again by itself; **Print again** on a job sends it once more. A job that had already reached its printer is left to the worker, which reads the printer's status or holds the printer, and never sends the file again.

### Back up and restore everything

A full backup takes `./data` and both volumes at once, with the stack stopped:

```sh
(
  umask 077
  mkdir -p backups
  docker compose stop
  docker run --rm -v conveyor_redis_data:/v/redis_data:ro -v conveyor_caddy_data:/v/caddy_data:ro \
    -v "$PWD/data:/v/data:ro" alpine tar -C /v --numeric-owner -czf - . > "backups/conveyor-full-$(date +%F).tgz"
  docker compose start
  cp .env backups/
)
```

`docker compose stop` takes about 3 seconds when no job is running, and up to a minute while a job is uploading to a printer ([Health checks, logs and stopping](#health-checks-logs-and-stopping)). Take full backups when the printers are idle. The tarball is created `0600`: it holds Caddy's CA private key and the secrets key next to the database, so anyone who can read it can sign certificates your devices trust and decrypt the printer credentials.

To restore it, on the same host or a new one with the same checkout and `.env`:

```sh
docker compose down
docker compose up --no-start
docker run --rm -i -v conveyor_redis_data:/v/redis_data -v conveyor_caddy_data:/v/caddy_data \
  -v "$PWD/data:/v/data" alpine \
  sh -c 'find /v/redis_data /v/caddy_data /v/data -mindepth 1 -delete && tar -C /v --numeric-owner -xzpf -' \
  < backups/conveyor-full-2026-11-24.tgz
docker compose run --rm -T --no-deps --user 10001:10001 --workdir /app/packages/api api bun -e \
  'import { openDb } from "@conveyor/shared/db"; import { cancelRestoredJobs } from "@conveyor/shared/queue"; const ids = cancelRestoredJobs(openDb("/data/conveyor.db")); console.log(`canceled ${ids.length} job(s) the backup had queued`)'
docker compose up -d --wait
```

`up --no-start` creates the volumes as Compose's own, so a new host doesn't warn about them. `--numeric-owner` keeps every file's owner (`10001` for `./data`, `999:1000` for Redis, `10002` for Caddy), so nothing needs a `chown` afterwards; `caddy-init` hands the volumes' top folders, which `up --no-start` made, back to Caddy on the next `up`.

## Containers run as uid 10001

The api, worker and web processes run as the unprivileged user `conveyor`, uid and gid `10001`, not as root. The web image starts as that user. The api and worker images start in a small entrypoint (`scripts/docker-entrypoint.sh`) that does one thing as root: if `/data` is not owned by `10001:10001`, it changes the owner of `/data` and everything in it, then drops to `10001` with `setpriv --no-new-privs` before the app starts. `secrets.key` keeps its `0600` mode, now for uid `10001`.

Everything in `./data` is readable only by uid `10001`. The entrypoint sets `umask 077`, so the database, job files and uploads are created `0600` and their folders `0700`. If `/data` itself is readable by other users (Docker creates it `0755`), the entrypoint makes it `0700` and logs `conveyor: /data is readable by other users, making it owner-only once`. When the api or worker opens the database, it creates a missing `conveyor.db` as `0600`, and an existing `conveyor.db`, `-wal` or `-shm` that other users can read is tightened to `0600`. So an existing install is tightened once, on its first start after the upgrade. Other files that older versions created `0644` (job files, uploads) keep their mode, but other users can't reach them through the `0700` folder.

- **New installs** need no step. Docker creates `./data` owned by root on the first `up`, and the entrypoint hands it over.
- **Upgrading an install whose `./data` is owned by root** needs no step either. The first start after the upgrade logs `conveyor: /data is not owned by 10001:10001, changing its owner once`. On the host, `./data` then belongs to uid `10001`, so use `sudo` to read it or to take a backup.
- **A file that is root-owned later**, for example one restored from a backup as root, is not fixed automatically, because the entrypoint only checks `/data` itself. Fix it with `sudo chown -R 10001:10001 data`, then start the stack.
- `chown` runs with `-P -h`, so it changes symlinks in `./data` themselves and never the files they point to.
- **With a `user:` override** on the api or worker in a compose override file, the entrypoint doesn't start as root, so it changes neither the owner nor the mode of `/data`. New files are still created owner-only, but `./data` itself keeps the mode Docker gave it. Run `chmod 700 ./data` yourself, as the user that owns it.

Compose also locks every container down:

| Service | Capabilities | Root filesystem | Writable paths |
| --- | --- | --- | --- |
| `api` | all dropped, then `CHOWN`, `SETUID`, `SETGID`, `DAC_READ_SEARCH` added back for the entrypoint | read-only | `/data` |
| `worker` | same as `api` | read-only | `/data`, and a tmpfs `/tmp` for `xvfb-run`, OrcaSlicer, PrusaSlicer and OpenSCAD |
| `web` | all dropped | read-only | none |
| `caddy` | all dropped, runs as `10002:10002` | read-only | the `caddy_data` and `caddy_config` volumes |
| `caddy-init` | all dropped, then `CHOWN` and `DAC_READ_SEARCH`; runs once as `0:0` with no network, then exits | read-only | the `caddy_data` and `caddy_config` volumes |
| `redis` (only with the `redis` profile, for the move from the Redis queue) | all dropped, runs as the image's `redis` user (`999:1000`) | read-only | the `redis_data` volume |

The four capabilities are the entrypoint's minimum: `CHOWN` and `DAC_READ_SEARCH` let the one-time `chown -R` change and walk a root-owned `./data` that already holds `0700` job directories, and `SETUID` and `SETGID` let `setpriv` switch to `10001`. The app itself has no effective capabilities, and `no-new-privileges` stops it gaining any. If you add a tool to the worker that writes outside `/data` and `/tmp`, it fails with `Read-only file system`: give it a `tmpfs` entry in `docker-compose.yml` rather than turning `read_only` off.

Caddy runs as `10002:10002` with no capabilities. It binds `:80` and `:443` because compose sets `net.ipv4.ip_unprivileged_port_start=0` in its own network namespace. `skip_install_trust` in the `Caddyfile` stops Caddy trying to add its local CA to the container's own trust store, which the read-only root would refuse. Redis needs no capability: its data volume is already owned by `redis`, so its entrypoint skips the `chown` and the user switch it does when started as root.

Before Caddy starts with `docker compose up`, the one-shot `caddy-init` service hands `caddy_data` and `caddy_config` to `10002:10002` and exits; Caddy waits for it to succeed. It lets an install whose volumes an earlier root Caddy wrote keep its local CA, its certificates and any ACME account: the first start logs `caddy-init: <n> paths handed to 10002:10002`, and every later start logs `0 paths`. It runs as root with only `CHOWN` (to change owners) and `DAC_READ_SEARCH` (to walk the `0700` directories it has already handed over), a read-only root, `no-new-privileges` and no network. If it fails, Caddy does not start; `docker compose logs caddy-init` says why.

`caddy-init` runs only on `docker compose up`. After a host reboot, Docker restarts Caddy from its `unless-stopped` policy without it, so a file made root-owned since the last `up` (a backup restored as root, say) stays unreadable to Caddy until you run `docker compose up -d` again, which re-runs the handover. What that does depends on the file. A root-owned certificate leaves Caddy running but unable to serve that site over HTTPS. A root-owned file of the local CA (`pki/authorities/local/`) makes Caddy exit at start (`provisioning CA 'local': loading root cert`), so Docker restarts it in a loop.

To go back to a root Caddy, set `caddy`'s `user` to `"0:0"`, remove the `caddy-init` service and the `caddy-init` entry under `caddy`'s `depends_on` (Compose rejects a file that depends on a service it doesn't define), then hand the volumes back to root once before starting it:

```sh
docker compose run --rm --no-deps --cap-add CHOWN --cap-add DAC_READ_SEARCH --entrypoint chown caddy -R -h 0:0 /data /config
```

`-h` changes a symlink itself, never the file it points to, as `caddy-init` does.

Redis runs only for an old install's first start after [the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue). A Redis volume holding a root-owned file, for example after a backup was restored as root, stops it from starting, and Compose restarts it in a loop. Its log ends in a `Permission denied` whose wording depends on which file is root-owned, for example:

- `Error moving temp append only file on the final destination: Permission denied`
- `Fatal error: can't open the AOF manifest file appendonlydir/appendonly.aof.manifest for reading: Permission denied`
- `Can't open or create append-only dir appendonlydir: Permission denied`

The worker then can't reach Redis and refuses to start until it can. Hand the volume back to `redis` once, then start the stack:

```sh
docker compose run --rm --no-deps --user 0 --cap-add CHOWN --cap-add DAC_READ_SEARCH --entrypoint chown redis -R 999:1000 /data
```

`CHOWN` changes the owner, and `DAC_READ_SEARCH` lets it walk the `0700` directories `redis` already owns. Both exist only for that one container.

## Switching the job queue

There is nothing to switch: SQLite is the only job queue, and `CONVEYOR_QUEUE=redis` stops the api and the worker at startup. An install that ran the Redis queue moves its jobs to SQLite once, on the worker's first start of the release that retires it ([Upgrading to the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue)).

## Upgrading to the release that retires the Redis queue

This release removes the Redis queue. SQLite is the only job queue, and the api and the worker refuse to start with `CONVEYOR_QUEUE=redis`. On its first start, before it takes any job, the worker moves the jobs still waiting or running in an old Redis queue to SQLite in one go, and records that it did. It never reads Redis again after that, and it leaves Redis itself untouched.

**Who this applies to:** an install that ran `CONVEYOR_QUEUE=redis`. That includes every install from before [the SQLite queue became the default](#upgrading-to-the-release-with-the-sqlite-queue-as-the-default), which ran Redis without setting it. An install already on the SQLite queue upgrades as usual; remove `CONVEYOR_QUEUE` from `.env` if it's there. Its worker finds nothing to move, logs one warning (`no Redis queue to move: Redis can't be reached …`) if Redis isn't running, and never looks again.

**Don't skip this release.** A later release removes the move. An install further behind must upgrade to this release first, let the worker move the queue, and only then go on to a newer one.

1. **Take a full backup** on the release you're upgrading from ([Back up and restore everything](#back-up-and-restore-everything)). It holds the database and the `conveyor_redis_data` volume together, and restoring it is the only way to roll back. Upgrade while the printers are idle: a job that is still running when the old worker stops is failed by the move, not run again (step 4).
2. **Update `.env`.** Remove `CONVEYOR_QUEUE=redis`. Keep `COMPOSE_PROFILES=redis` for now, or add it if it isn't there, so Compose starts Redis and the worker can read the queue on its first start.
3. **Upgrade:** `git pull`, then `docker compose up -d --build --wait`.
4. **Check the move** in `docker compose logs worker`. The worker logs one line, for example:

   ```
   moved the Redis queue to SQLite: 3 queued, 0 canceled, 1 failed (1 printer(s) held), 0 already in SQLite
   ```

   - **queued:** jobs that were waiting, including those held back for a busy or held printer and those in a paused queue. They are on the SQLite queue now, in their old order per printer, under **Jobs › On the belt**, and run as usual. A job for a held printer keeps waiting until you release the hold.
   - **canceled:** jobs canceled while they waited. They never ran, and history shows them canceled.
   - **failed:** jobs that were running when the old worker stopped, which fail with "the worker stopped before recording how this job ended; check the printer before you retry" and show in **Needs you**, and any job whose request couldn't be read, which fails with "its request couldn't be read when the Redis queue was moved to SQLite".
   - **printer(s) held:** of those failed jobs, the ones that were sending to or printing on a printer hold that printer, with "the worker stopped while this job was sending to or printing on this printer, before the Redis queue was moved to SQLite; check the printer before releasing it". Check each held printer, since the print may be on the bed or still running, then choose **Release hold** on its card on the Printers page ([Releasing a held printer](#releasing-a-held-printer)).
   - **already in SQLite:** jobs the database already had, left as they were.

   A failed job whose retry the old api claimed but never queued comes back to **Needs you**, so you can retry it again.
5. **Stop Redis.** Remove `COMPOSE_PROFILES=redis` from `.env`, then run `docker compose stop redis`. Compose still gives the worker `REDIS_URL`, but it never reads it again. Keep the `conveyor_redis_data` volume until you're sure you won't roll back; then `docker compose rm -f redis` and `docker volume rm conveyor_redis_data` delete it.

**If the api or the worker refuses to start.** With `CONVEYOR_QUEUE=redis` still in `.env`, both stop at startup with "CONVEYOR_QUEUE=redis is no longer supported: the Redis queue was retired, and SQLite is the only job queue. …": remove the line (step 2). Otherwise the worker refuses when this install ran the Redis queue and it can't read that queue. It moves nothing until it has read the whole queue, so no job is half-moved. Compose restarts it with a growing delay, so `--wait` fails, `docker compose ps` shows the worker `restarting`, and `docker compose logs worker` repeats one of:

```
refusing to start: this install ran the Redis queue, and its jobs haven't been moved to SQLite yet, but REDIS_URL is unset. Set REDIS_URL for the worker to the Redis the old release used (Compose's is redis://redis:6379), then start the worker again (docs/self-hosting.md#upgrading-to-the-release-that-retires-the-redis-queue)
```

```
refusing to start: this install ran the Redis queue, and its jobs haven't been moved to SQLite yet, but Redis can't be reached (…). Start Redis once (docker compose --profile redis up -d redis), then start the worker again (docs/self-hosting.md#upgrading-to-the-release-that-retires-the-redis-queue)
```

- **`REDIS_URL is unset`:** the worker runs outside Compose, or an override file removed the variable. Set `REDIS_URL` for the worker to the Redis the old release used (Compose's is `redis://redis:6379`) and start it again.
- **`Redis can't be reached (…)`:** Redis isn't running, usually because `COMPOSE_PROFILES=redis` is missing from `.env`. Run `docker compose --profile redis up -d redis`, then `docker compose up -d --wait`. The worker reads the queue and logs the line from step 4; go on with step 5. If Redis itself doesn't start, `docker compose logs redis` says why; a root-owned file in its volume is covered under [Containers run as uid 10001](#containers-run-as-uid-10001).

**Rolling back** is only possible by restoring the backup from step 1. Once jobs have run on SQLite, the previous release would run the Redis queue's jobs again, because its Redis volume still holds them. To go back, stop the stack, check out the release you upgraded from, and restore the full backup and the `.env` saved with it ([Back up and restore everything](#back-up-and-restore-everything)).

## Upgrading to the release with the SQLite queue as the default

That release made the SQLite queue the default and let an install either keep the Redis queue or move to SQLite by emptying it first. Neither choice exists any more: the Redis queue is retired, and the worker moves an old Redis queue's jobs to SQLite itself. Whether you upgrade from that release or an earlier one, follow [Upgrading to the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue). `CONVEYOR_QUEUE_UNSTABLE` is no longer read; remove it from `.env`.

## Upgrading to the release that retires MOONRAKER_API_KEY

The worker used to send `MOONRAKER_API_KEY` with status and cancel requests to any Moonraker printer that had no key of its own saved, whatever its address. Anyone with the password could point such a printer at a host they control and collect the key. Now a printer's own saved key is the only one sent, and it follows the printer only while its address and software stay the same.

Before upgrading, check each Moonraker printer's address in **Settings**: the key is saved on every key-less Moonraker printer as it stands at that first start, so a printer pointed at a host you don't recognise would get it. On its first start of this release, the worker saves `MOONRAKER_API_KEY`, encrypted, as the API key of each Moonraker printer that has none, and logs which printers it saved it on. It then never reads the variable again, so remove it from `.env`. A printer you add later needs its key saved in Settings. If the variable was unset at that first start, nothing is saved, and setting it later only logs a warning.

## Upgrading to a release with the Host allowlist

Breaking change: the API now answers only to `localhost`, `127.0.0.1`, `[::1]`, `CONVEYOR_DOMAIN` and the names in `CONVEYOR_ALLOWED_HOSTS`; any other `Host` gets `421`. If you reach the API by a LAN IP or a name outside Compose, through your own proxy, as `0.0.0.0`, or from a phone in dev, set `CONVEYOR_ALLOWED_HOSTS` to those names before upgrading ([Requests from other sites](#requests-from-other-sites)). Compose with Caddy and the Vite dev server on `localhost` need nothing.

## Upgrading to a release with retention

The first worker that runs retention removes nothing. It records the time instead, and job folders and uploads older than `CONVEYOR_RETENTION_DAYS` (default 30) start being removed 30 days after the upgrade ([Disk retention](#disk-retention)). To keep everything, set `CONVEYOR_RETENTION_DAYS=0` before upgrading. The job history in SQLite is untouched.

## Upgrading from v0.1.x

v0.1.4 is the last tagged release. Upgrading from it crosses every change below at once, so do them in this order:

1. **Resume a paused queue.** Run `docker compose exec redis redis-cli HGET bull:conveyor-jobs:meta paused`. If it prints `1`, resume the queue first ([Upgrading from BullMQ 5](#upgrading-from-bullmq-5-v014-and-earlier)): the worker can't move a paused v0.1.4 queue's jobs to SQLite.
2. **Take a full backup** while the stack is still on v0.1.4 ([Back up and restore everything](#back-up-and-restore-everything)). It is the only way back: Redis 8 rewrites the queue volume in a form Redis 7 can't read, and once jobs have run on SQLite, v0.1.4 would run its Redis jobs again.
3. **Update `.env`.** v0.1.4 had no login, and the api now refuses to start without one. Add `CONVEYOR_PASSWORD` and `CONVEYOR_AUTH_SECRET` ([First run](#first-run), step 3), and copy any new lines from `.env.example`. v0.1.4 ran the Redis queue, which is retired: add `COMPOSE_PROFILES=redis`, so Redis starts and the worker can move its jobs to SQLite on its first start, and don't set `CONVEYOR_QUEUE`.
4. **Keep LAN access if you had it.** v0.1.4 published ports 80 and 443 on every interface; now Caddy listens on `127.0.0.1` only. To reach Conveyor from other devices again, set `CONVEYOR_BIND` ([Network exposure](#network-exposure)).
5. **Move a custom hostname out of the `Caddyfile`.** If you replaced `localhost` in it, put that name in `CONVEYOR_DOMAIN` and run `git checkout Caddyfile`, or the next step stops on a conflict.
6. **Get the new code:** `git pull && git submodule update --init`. Go no further than the release that retires the Redis queue, since a later one no longer moves it ([Upgrading to the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue)).
7. **Recreate the network:** `docker compose down`. Never add `-v`, which deletes the volumes. The fixed network for Caddy's address can't be applied to the old one ([Failed logins](#failed-logins-and-the-client-address)).
8. **Start:** `docker compose up -d --build --wait`.
9. **Check the one-time steps in the logs:** `docker compose logs api worker caddy-init` should show `conveyor: /data is not owned by 10001:10001, changing its owner once`, `caddy-init: <n> paths handed to 10002:10002`, `moved the Redis queue to SQLite: …`, and `[secrets] generated a new key` if you didn't set `CONVEYOR_SECRETS_KEY`. Back that new `./data/secrets.key` up. What the move's counts mean, and the printers it may hold, are in [the Redis queue upgrade](#upgrading-to-the-release-that-retires-the-redis-queue), step 4.
10. **Stop Redis:** remove `COMPOSE_PROFILES=redis` from `.env` and run `docker compose stop redis`.
11. **Sign in** at your Conveyor address with `CONVEYOR_PASSWORD`, and check the printers and history are there.

**To roll back**, stop the stack, check out `v0.1.4`, restore the full backup from step 2 and the `.env` saved with it, then `docker compose up -d --build`. The sections below say why each step exists: [encrypted printer secrets](#upgrading-and-rolling-back), [Redis 8](#upgrading-from-redis-7-v014-and-earlier), [uid 10001](#containers-run-as-uid-10001).

## Upgrading from BullMQ 5 (v0.1.4 and earlier)

This applies only if the job queue was paused. Conveyor never pauses it itself, so a pause comes from someone running `pause()` or a BullMQ admin tool by hand.

Resume a paused queue while the stack still runs v0.1.4 or earlier. Those releases use BullMQ 5, which keeps the jobs of a paused queue in a separate list. BullMQ 6, which the worker uses to read the old queue when it [moves it to SQLite](#upgrading-to-the-release-that-retires-the-redis-queue), no longer reads that list, so those jobs would not be moved, and the worker never reads Redis again.

Check before upgrading. This prints `1` when the queue is paused and nothing when it isn't:

```bash
docker compose exec redis redis-cli HGET bull:conveyor-jobs:meta paused
```

If it prints `1`, resume it from the api container, still on the old release:

```bash
docker compose exec -w /app/packages/api api bun -e 'const { Queue } = await import("bullmq"); const { Redis } = await import("ioredis"); const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null }); const q = new Queue("conveyor-jobs", { connection }); await q.resume(); console.log("paused:", await q.isPaused()); await q.close(); connection.disconnect();'
```

It prints `paused: false` when it's done. If you already upgraded with the queue paused, the paused jobs stay in Redis and aren't moved: restore the full backup on the old release, resume the queue, and upgrade again.

## Upgrading from Redis 7 (v0.1.4 and earlier)

The release after v0.1.4 moved the compose `redis` service from `redis:7-alpine` to `redis:8-alpine`, which now starts only for the worker's first start, to move the queue. The change is one-way. Redis 8 reads the volume Redis 7 left, but once it rewrites its append-only file, which it does on its own as the file grows, Redis 7 refuses the volume (`Can't handle RDB format version 15`). The full backup taken on v0.1.4 ([Upgrading from v0.1.x](#upgrading-from-v01x), step 2) holds the volume as Redis 7 wrote it, so restoring it on a `v0.1.4` checkout, whose compose file runs `redis:7-alpine`, is the way back.

The volume is `conveyor_redis_data` because the compose project is named `conveyor`; `docker volume ls` shows it.

Redis 8's image loads four add-on modules on start (RedisBloom, RediSearch, RedisTimeSeries and RedisJSON), and Conveyor uses none of them. The compose service mounts an empty, read-only `tmpfs` over the image's module folder, `/usr/local/lib/redis/modules`, so none of them load. The vector-set type is built into Redis 8 itself and stays.

## Releasing a held printer

Conveyor holds a printer when it can't tell whether a job started on it:

- The printer didn't answer the print start (`MOONRAKER_START_TIMEOUT_MS`, `ELEGOO_START_TIMEOUT_MS`). The job fails with "The
  printer didn't answer the print start, so it may have started", and the printer is held.
- A worker stopped while it was sending a job to the printer, a worker restarted
  mid-print and couldn't reconnect, the printer never confirmed a cancel, or the job settled during upload
  before the printer confirmed it. The printer is held with a reason ending "check the printer before releasing
  it", and the job fails with the same reason, except that a settle during upload which already carried its own
  error keeps that error.
- A job was sending to or printing on the printer when an old Redis queue's worker stopped, and the new worker
  moved that queue to SQLite ([Upgrading to the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue)).
  The printer is held with "the worker stopped while this job was sending to or printing on this printer, before
  the Redis queue was moved to SQLite; check the printer before releasing it".

While a printer is held, no other job is sent to it: a new one is refused, and one already queued waits, its page saying "The printer is on hold", until you release it. Check the printer, stop or remove anything it should not be printing, then choose **Release hold**
on its card on the Printers page. To release it from a shell instead, log in first if authentication is on
(the default); the session cookie goes in a private temporary file:

```sh
jar=$(mktemp)
read -rs CONVEYOR_PW
printf '{"password":"%s"}' "$CONVEYOR_PW" |
  curl -fsS -c "$jar" -H 'content-type: application/json' --data-binary @- https://localhost/api/auth/login
curl -fsS -b "$jar" -H 'content-type: application/json' -d '{"confirm":true}' \
  https://localhost/api/catalog/printers/<printer-id>/release
rm -f "$jar"; unset CONVEYOR_PW
```

`read -rs` keeps the password out of the shell history and the process list. A password containing `"` or
`\` must be JSON-escaped in the first command. With `CONVEYOR_AUTH=disabled`, only the second `curl` is
needed, without `-b "$jar"`. Replace `localhost` with your `CONVEYOR_DOMAIN` if you set one; for Caddy's local
certificate, add `-k` or trust its root ([HTTPS on the LAN](#https-on-the-lan-trusting-caddys-local-ca)).

## Local development without Docker

`bun run dev:api` reads the same variables from your shell. Export `CONVEYOR_PASSWORD` and `CONVEYOR_AUTH_SECRET`, or `CONVEYOR_AUTH=disabled`, before you start it. Over plain HTTP, also set `CONVEYOR_COOKIE_INSECURE=1` so the browser keeps the session cookie. Outside Compose, set these for both the api and the worker, with absolute paths, because `dev:api` and `dev:worker` each run in their own package folder and a relative path would give them separate databases and secrets keys:

- `DATA_DIR` and `DB_PATH` default to `/data` and `/data/conveyor.db`, and the folder isn't created for you: `mkdir -p data`, then `DATA_DIR="$PWD/data" DB_PATH="$PWD/data/conveyor.db"` from the repo root.
- Leave `REDIS_URL` unset. Only the worker reads it, once, to move the queue of an install that ran the Redis queue ([Upgrading to the release that retires the Redis queue](#upgrading-to-the-release-that-retires-the-redis-queue)); for such a database, point it at that Redis, for example `redis://127.0.0.1:6379`, for the worker's first start.
- `CONVEYOR_PROFILES_ROOT` defaults to `/profiles`; set it to `"$PWD/profiles"` so the worker finds the bundled profiles.
- `CONVEYOR_SEED_DEMO_PRINTERS=1` gives a new database two demo printers, "Garage Klipper" and "Elegoo Neptune", pointed at `127.0.0.1`. The tests and the visual stack set it. Leave it unset outside development: without it, a new database gets no printers. It never adds printers to a database that has been opened before.

The [README](../README.md#toolchain) has the full stub-mode commands.

## Printers on the LAN

The worker talks to printers over your network from the Compose bridge network. Store each printer's IP address in its address field, and give the printer a DHCP reservation so the address doesn't change. mDNS names such as `printer.local` aren't supported in the containers: they resolve names through DNS only and have no mDNS resolver, so `network_mode: host` doesn't help either.

## Runtime directories

`./data` is mounted into both `api` and `worker`: uploaded STLs, job artifacts (`*.stl`, `*.gcode`), the SQLite database and, unless `CONVEYOR_SECRETS_KEY` is set, `secrets.key` live there. `./profiles` holds the locked slicer profiles (read-only) and is mounted into both `api` and `worker`: the worker slices with it, and the `api` reads it so the raw JSON editor can fall back to the bundled profile when the database has no edited copy. `./scad` is the gridfinity-rebuilt-openscad submodule.

## Routing in the Caddyfile

Caddy sends everything under `/api/` to `api` and strips the prefix (`handle_path`), so `/api/jobs/active` reaches the API's own `/jobs/active`. Everything else goes to `web`, so pages such as `/jobs` and `/jobs/<id>` load directly. `https://localhost/api/health` answering `{"ok":true}` means Caddy, its certificate and the API are all up; the `compose` CI job waits on it. Anything that calls the API through Caddy, such as a script or a health probe, adds `/api` in front of the path: `curl https://localhost/api/health`. The site address is `{$CONVEYOR_DOMAIN:localhost}`; set the name in `.env`, not here ([The name Caddy serves](#the-name-caddy-serves)). Let's Encrypt needs no email address.

## Slicer and CAD engines in the worker image

The worker Dockerfile's `openscad` stage builds OpenSCAD from source with `scripts/build-openscad.sh`, which fetches and checks it with `scripts/fetch-openscad-source.sh`, on `debian:trixie-slim`, for the host architecture. The distro release cannot parse the gridfinity library ([archive/M1-WORKER-ENGINES.md](archive/M1-WORKER-ENGINES.md)), so the script builds the upstream release candidate `openscad-2026.11-RC0` (commit `9ba0cee7c94785fac0ca8dfe040b965a12a25ed1`) from its source tarball, `openscad-2026.11-RC0.src.tar.gz` on the upstream GitHub release. Before building it checks three things, and any failing fails the build: the pinned sha256, the tarball's GnuPG signature (`.asc`), and that its `COMMIT.txt` names the pinned commit. The signature must be a good one from the OpenSCAD release key, `OpenSCAD <dev@openscad.org>`, fingerprint `E2EB DADD 336F F516 ADD5 1A78 F3E1 2CCC 2216 4A0F` (as listed on openscad.org/downloads). The key is vendored as `scripts/openscad-release-key.asc`, and `scripts/verify-openscad-signature.sh` checks it with `gpgv`. A missing or empty `.asc`, a bad signature, and a signature from any other key all fail. The build is headless (`NULLGL`, no GUI or OpenGL) and links only against Debian trixie's shared libraries, so the final image carries no bundled libraries and sets no `LD_LIBRARY_PATH`.

### OpenSCAD's corresponding source

OpenSCAD is GPL-2.0-or-later, so the worker image must come with its exact source. That source is the tarball above, which bundles every submodule (manifold, Clipper2, OpenCSG, mimalloc) and is byte-identical on both arches:

- **In the image:** `/opt/openscad/share/doc/openscad/SOURCE` names the version, commit, tarball URL and sha256, and `COPYING` sits next to it.
- **Upstream:** `https://github.com/openscad/openscad/releases/download/openscad-2026.11-RC0/openscad-2026.11-RC0.src.tar.gz`, or `git archive` of the commit with its submodules.
- **On each Conveyor release:** the release workflow attaches the same tarball, its `.asc` and its sha256 to the GitHub release, so the source stays available from Conveyor even if upstream moves it.
- **The libraries it links:** Debian trixie packages, whose source is the matching Debian source package (`apt-get source`, or <https://snapshot.debian.org>).

`scripts/install-orca.sh <x.y.z> <auto|1|0>` installs the OrcaSlicer AppImage for the host architecture from the pinned release, 2.4.1 by default, and checks it against a pinned sha256. A checksum mismatch fails the build in every mode. If the build is given an `orca-cache` build context (`--build-context orca-cache=<dir>`) holding the AppImage for its architecture, the script uses that file instead of asking GitHub's API, and checks it against the same pin. Without one, the Dockerfile's empty `orca-cache` stage is used and the script downloads as usual. The `ORCA_ENABLE` build argument picks the mode:

| `ORCA_ENABLE` | Behaviour |
| --- | --- |
| `1` | Required: any failure fails the build. |
| `auto` (default) | Best effort: API rate limits and network errors are retried; if Orca still cannot be installed, the build continues, writes `/opt/orca/NOT_INSTALLED` with the reason, and Orca-profile jobs fail at the slice stage. PrusaSlicer still works. |
| `0` | Skipped. |

Orca is GUI-linked, so the worker runs it under `xvfb-run`. After extracting the AppImage, the script deletes `squashfs-root/resources/web`. That folder holds the web pages of Orca's GUI onboarding, including an old `swiper` with a fixed critical CVE (CVE-2026-27212), and a headless `--slice` never reads it.

### Bumping the OpenSCAD pin

Pin only upstream releases or release candidates that publish a signed `openscad-<version>.src.tar.gz`; nightly snapshots have no matching source tarball.

1. Pick the release on `https://github.com/openscad/openscad/releases`, and download its `.src.tar.gz`, `.asc` and `.sha256`. Check the `.sha256` against `sha256sum` of your own download, and the signature with `scripts/verify-openscad-signature.sh <tarball> <tarball>.asc`.
2. In `scripts/fetch-openscad-source.sh`, set `VERSION`, `SHA256`, and `COMMIT` to the full commit the release tag points at (`gh api repos/openscad/openscad/git/ref/tags/openscad-<version>`). Its first eight characters must match the tarball's `COMMIT.txt`.
3. If the build needs new libraries, add the `-dev` packages to the `openscad` stage and their runtime packages to the final stage. Find them with `ldd /opt/openscad/bin/openscad` in the builder.
4. If upstream rotates its signing key, replace `scripts/openscad-release-key.asc` with the new key from `https://files.openscad.org/OpenSCAD_public_key.asc`, and `FINGERPRINT` in `scripts/verify-openscad-signature.sh` with the fingerprint openscad.org/downloads lists. Check that the two agree before committing.
5. Open the PR. CI's `orca slice` job builds OpenSCAD on x86_64, renders a cube and a real gridfinity bin, and slices both as uid 10001. Nothing in CI builds on aarch64, so check it on an arm64 host with `bun scripts/gridfinity-smoke.ts` in the image.

### Bumping the OrcaSlicer pin

The bundled profile in `profiles/orca-klipper-pla-0.2/` only loads in the Orca release it was exported from. A newer release can reject it with "Preset was not found in the loaded bundle", so bump the release and the profile together:

1. In the new OrcaSlicer, re-export the three leaf presets (machine, process, filament) into `profiles/orca-klipper-pla-0.2/`, and update the version in its `README.md`.
2. Set the new version as the `ORCA_RELEASE` default in `packages/worker/Dockerfile` and `scripts/install-orca.sh`.
3. Replace the `pinned_sha256` entries in `scripts/install-orca.sh` with the new x86_64 and aarch64 AppImage names and their sha256. `gh api repos/OrcaSlicer/OrcaSlicer/releases/tags/v<x.y.z> --jq '.assets[] | "\(.name) \(.digest)"'` lists both, or run `sha256sum` on the downloads. Also update `ORCA_RELEASE`, `ORCA_ASSET` and `ORCA_SHA256` (the x86_64 AppImage) in the `orca slice` job of `.github/workflows/ci.yml`: that job downloads the AppImage itself, authenticated with the job's token, caches it by version and sha256, and hands it to the build.
4. Open the PR. CI's `orca slice` job builds the worker with `ORCA_ENABLE=1` and slices a cube with the bundled profile as uid 10001, so a profile the new release rejects fails there.
