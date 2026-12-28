# @marianmeres/ip-country

[![NPM](https://img.shields.io/npm/v/@marianmeres/ip-country)](https://www.npmjs.com/package/@marianmeres/ip-country)
[![License](https://img.shields.io/npm/l/@marianmeres/ip-country)](LICENSE)

IP address in, two-letter country code out (`"SK"`), or `null` when it is not known. For
Node.js servers, on any host, behind Cloudflare or not.

- Lookups read a local database file, the free
  [IPinfo Lite](https://ipinfo.io/products/free-ip-database). There are no network calls, and
  no user's IP address goes to a third party.
- IPv4 and IPv6.
- A replaced database file is picked up without a restart. If the new file is corrupt, the old
  data stays in use.
- A helper gets the client's IP address from a request. It trusts exactly one source, the one
  you configure.

The package does not contain the database and does not download it. See
[Deployment](#deployment).

## Installation

```sh
npm install @marianmeres/ip-country
```

## Usage

```ts
import { createIpCountry, getClientIp } from "@marianmeres/ip-country";

// once per process: the whole database is held in memory, tens of MB
const ipCountry = await createIpCountry("/data/ipinfo/ipinfo_lite.mmdb", {
	onReload: (buildDate) => console.log("IP database reloaded, built", buildDate),
	onReloadError: (error) => console.error("IP database not reloaded", error),
});

ipCountry.lookup("1.0.0.1"); // "AU"
ipCountry.lookup("::ffff:1.0.0.1"); // "AU", the same address on a dual-stack socket
ipCountry.lookup("192.168.1.1"); // null
ipCountry.lookup("nonsense"); // null, it never throws

// in a request handler
const ip = getClientIp({
	source: "x-real-ip",
	headers: req.headers,
	remoteAddress: req.socket.remoteAddress,
});
const country = ipCountry.lookup(ip); // a null IP address is fine too
```

`createIpCountry()` rejects when the file is missing or unusable. For most apps that should not
stop the start:

```ts
const ipCountry = await createIpCountry(path).catch((error) => {
	console.error("Running without countries", error);
	return null;
});
const country = ipCountry?.lookup(ip) ?? null;
```

Nothing is watched after a rejection. A file that appears later needs a new call, or a restart.

### Health check

`buildDate` tells when the loaded data was built. An old date means that the download is
broken:

```ts
const ageInDays = (Date.now() - ipCountry.buildDate.getTime()) / 86_400_000;
const healthy = ageInDays < 15;
```

The number follows from the schedule of the download. IPinfo builds the database daily, so with
the weekly download from [Deployment](#deployment) the data is up to 8 or 9 days old when all is
well, and about a week older after one failed run. With another schedule, change the number.

## Client IP: choose one source

A client can send any header it likes, so the app names the one source it trusts. The helper
never guesses and never falls back to another one.

| Deployment        | `source`             | Safe only if                                               |
| ----------------- | -------------------- | ---------------------------------------------------------- |
| Directly exposed  | `"socket"` (default) | always: it cannot be forged through a header               |
| Behind your nginx | `"x-real-ip"`        | nginx sets it from `$remote_addr`, and is the only way in  |
| Behind Cloudflare | `"cf-connecting-ip"` | the origin accepts traffic from Cloudflare and nobody else |

For nginx:

```nginx
proxy_set_header X-Real-IP $remote_addr;
```

- When the configured header is missing, or is not a single valid IP address, the result is
  `null`.
- Behind a proxy, `"socket"` is the address of that proxy. If every country comes out as
  `null`, check the source first.
- `x-forwarded-for` is not supported. It is safe only with a count of the trusted proxies.

## Deployment

1. Create a free [IPinfo](https://ipinfo.io) account and store its token as a secret on the
   server.

2. Install the download on the server: a [script](host/ipinfo-lite.sh) that needs only `sh` and
   `curl`, and a systemd [service](host/ipinfo-lite.service) and
   [timer](host/ipinfo-lite.timer) that run it every week. They are not in the npm package, so
   get them from GitHub, and read them first, because they run as root:

    ```sh
    curl -fsSLO "https://raw.githubusercontent.com/marianmeres/ip-country/master/host/ipinfo-lite.{sh,service,timer}"

    sudo install -d -m 755 /srv/ipinfo
    sudo install -m 600 /dev/null /etc/ipinfo.env # empties it if it is there already
    sudoedit /etc/ipinfo.env                      # IPINFO_TOKEN=...

    sudo install -m 755 ipinfo-lite.sh /usr/local/bin/ipinfo-lite
    sudo install -m 644 ipinfo-lite.service ipinfo-lite.timer /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl start ipinfo-lite.service # the first download, and the proof of the token
    sudo systemctl enable --now ipinfo-lite.timer
    ```

    Do not leave out the `start`: the timer alone waits for the next Sunday. To see when it runs
    next, and what the last runs said:

    ```sh
    systemctl list-timers ipinfo-lite.timer
    sudo journalctl -u ipinfo-lite.service
    ```

    The script downloads to a temporary file in the same directory, checks that it is a whole
    database, and renames it over the live one, so an app never reads a half-written file. After
    any failure the old file stays, and the service is `failed` until the next good run, which a
    monitor of systemd units notices.

    A host without systemd can run the same script from cron, with `IPINFO_TOKEN` in its
    environment.

3. Keep one copy per server and mount its **directory** into the containers, read-only.
   Mounting the single file would hide every replacement from the container.

    ```yaml
    volumes:
      - /srv/ipinfo:/data/ipinfo:ro
    ```

4. Set the path of the database and the client IP source in the config of each app.

5. Credit IPinfo with a link in each app, for example in the footer or on the legal page. The
   licence of the data ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)) asks
   for it.

    ```html
    <p>IP address data is powered by <a href="https://ipinfo.io">IPinfo</a>.</p>
    ```

## What to use the result for

- **An IP address is personal data under the GDPR.** If the country is all you need, store the
  country and not the address.
- **The country of an IP address is a good guess, not a fact.** VPNs, mobile networks and
  company networks all move people. Use it for a default language or currency. It is not
  reliable enough as VAT evidence, or for hard blocking.

## API

See [API.md](API.md) for the complete reference.

## Example

A small client and server app, on [demino](https://github.com/marianmeres/demino) and
[vanilla-ui](https://github.com/marianmeres/vanilla-ui), without a build step. It needs no
IPinfo account:

```sh
pnpm install
pnpm run example # http://127.0.0.1:21500
```

See [example/](./example/README.md).

## Development

Node LTS (`.node-version`), pnpm, Biome, `node:test`. The source is erasable-only TypeScript
that Node runs directly; `dist/` is built only for publishing. The tests need no token and no
network.

| Command                             | Does                                                                 |
| ----------------------------------- | -------------------------------------------------------------------- |
| `pnpm install`                      | installs the dev tooling                                             |
| `pnpm test` / `pnpm run test:watch` | `node --test` over `tests/**/*.test.ts`                              |
| `pnpm run typecheck`                | `tsc --noEmit` over `src`, `tests` and `example`                     |
| `pnpm run lint`                     | `biome check .`: format, lint and import order, read-only            |
| `pnpm run format`                   | `biome check --write .`: fixes all of the above                      |
| `pnpm run ci`                       | typecheck + lint + test, what CI runs                                |
| `pnpm run build`                    | `tsc -p tsconfig.build.json` → `dist/`                               |
| `pnpm run release`                  | `ci`, then bump, commit, tag, push (`@marianmeres/release` via npx)  |
| `pnpm run rp` / `pnpm run rpm`      | patch / minor release: `ci`, bump, tag, build and publish, then push |

## License

[MIT](LICENSE) for the code. The database has its own licence, see
[Deployment](#deployment).
