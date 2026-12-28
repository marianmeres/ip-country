# @marianmeres/ip-country — Agent Guide

## Quick Reference

- **What**: IP address → ISO 3166-1 alpha-2 country code or `null`, from a local IPinfo Lite
  MMDB file that is reloaded when it is replaced. Plus `getClientIp`, which reads the client IP
  from exactly one configured source.
- **Stack**: TypeScript (erasable-only), Node LTS (`.node-version`), pnpm, `node:test`, Biome.
- **Runtime**: Node.js servers only.
- **Dependency**: [maxmind](https://www.npmjs.com/package/maxmind) (the MMDB parser). Keep it
  the only one.
- **Registry**: npm, public. Not on JSR.
- **Install**: `pnpm install` | **Test**: `pnpm test` | **Check all**: `pnpm run ci` |
  **Build**: `pnpm run build` | **Example**: `pnpm run example` (port 21500) | **Release**:
  human only

## Project Structure

```
src/index.ts             the only entry point (package.json "exports"); re-exports the two modules
src/ip-country.ts        createIpCountry: load, check, look up, watch, reload
src/client-ip.ts         getClientIp, CLIENT_IP_SOURCES
tests/*.test.ts          node:test suites, import from ../src/index.ts, never from dist
tests/mmdb.ts            minimal MMDB writer: builds the databases the tests need
tests/fixtures/          IPinfo's own 100-network sample (CC BY 4.0, see its README.md)
host/                    for a server, not for an app: the weekly download of the database, as an
                         sh script and a systemd service and timer; tests/ipinfo-lite.test.ts runs
                         the script; not in the npm package
example/                 demino server + vanilla-ui page, no build step; tests/example.test.ts runs it
dist/                    `tsc -p tsconfig.build.json` output; gitignored; the only code npm gets
tmp/                     scratch, gitignored
README.md, API.md        human docs: overview and deployment / complete reference
```

## Key Behaviors

Each of these has a test. Changing one is a breaking change.

1. `lookup()` never throws. Anything that is not a known public IP address is `null`, a damaged
   record included.
2. Private, loopback and link-local addresses are `null` by a rule in the code
   (`NON_PUBLIC`), whatever the database says. IPv4-mapped IPv6 is unmapped in the code too.
3. Creation and reload go through the same `load()`, so they accept the same files. It also
   checks that the database has country codes, because `maxmind` alone accepts a file with a
   damaged beginning or another schema, and every lookup would then quietly be `null`.
4. A failed reload keeps the old data and calls `onReloadError`. The library logs nothing.
5. Only the latest reload counts, and none after `close()` (the `latest` counter).
6. The watching is `fs.watchFile` (polling, every 5 s) with `persistent: false`, so it does not
   keep the process alive.
7. `getClientIp` reads one source and never falls back to another. An unknown `source` throws,
   `x-forwarded-for` included.

## Critical Conventions

1. **Runtime policy** — Node at the keyboard and in production, npm as the registry. No
   `Deno.*`, `Bun.*`, `bun:*`, `jsr:` or `npm:` specifiers. Nothing is built, tested or
   documented for Bun or Deno.
2. **Erasable TypeScript** — no `enum`, `namespace`, constructor parameter properties;
   `import type` for types; explicit `.ts` import extensions (rewritten to `.js` on emit).
   Node strips types and never checks them: `pnpm run typecheck` is the only type gate.
3. **Formatting** — tabs, 4 wide, 90 columns, double quotes (`biome.json`); manifests
   (`package.json`) at 2 spaces; YAML 2 spaces. `pnpm run format` before committing;
   `pnpm run lint` is the read-only check CI runs.
4. **One provider, no adapter layer** — the provider's field name is only in `countryCode()`.
5. **The database is never in the repo or in the package**, and the library never downloads it.
   The sample in `tests/fixtures/` is the exception, and it is not published. The download is
   the script in `host/`, with only `sh` and `curl`. It has to work with the tools of Debian,
   Alpine (BusyBox) and macOS, and its comments say what is easy to lose.
6. **Tests need no token and no network.** They speed the polling up by mocking
   `fs.watchFile`, so `src/` has to call it as `fs.watchFile(…)` on the default import. A test
   that expects nothing to happen first waits with `settle()`.
7. **Publishing** — npm gets `dist` + `API.md` + `AGENTS.md` (`files`). Releasing is a human
   action: `pnpm run rp` / `rpm` (patch / minor), or
   `pnpm run release major --before-push "pnpm run publish:npm"`. A failing `ci` changes
   nothing, and a failed publish leaves the commit and tag local. The manifest says `0.0.0`
   until the first release (`rpm` → 0.1.0): the release tool only bumps.
8. **Public package** — no private project, company or package names in source, docs, comments
   or tests.

## Out of Scope

City, region, coordinates, timezone; VPN detection; country names, flags, currencies; framework
middleware; a remote API fallback; storing results. Possible later: ASN lookup,
`x-forwarded-for` with a count of trusted proxies.

## Before Making Changes

- [ ] Add or extend a test in `tests/`, then run `pnpm run ci`
- [ ] Changed `example/`? Look at the page too: the test covers the server, not the browser code
- [ ] Changed the schedule in `host/`? The README's "Health check" and `example/server.ts`
      have a number of days that follows from it
- [ ] Keep this file, `README.md` and `API.md` in step with the code

## Documentation Index

- [README.md](./README.md) — overview, client IP sources, deployment
- [API.md](./API.md) — complete reference
- [example/README.md](./example/README.md) — the example app
