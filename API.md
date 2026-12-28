# API

Everything is exported from `@marianmeres/ip-country`. ESM, Node.js only.

## Functions

### `createIpCountry(path, options?)`

Loads an IPinfo Lite database and returns the lookup instance. Create one per process, not one
per request: it holds the whole file in memory.

**Parameters:**

- `path` (`string`): the database file, in MMDB format, not gzipped
- `options` ([`IpCountryOptions`](#ipcountryoptions), optional)

**Returns:** `Promise<`[`IpCountry`](#ipcountry)`>`

**Rejects** with an `Error` whose `cause` is the original error, when:

- the file is missing or cannot be read (`error.cause.code` is `"ENOENT"`, …)
- it is not an MMDB database: an incomplete download, a saved error page, a gzipped file
- it has no country codes where IPinfo Lite has them (the field `country_code`), as in a
  database from another provider

Nothing is watched after a rejection.

**Example:**

```ts
const ipCountry = await createIpCountry("/data/ipinfo/ipinfo_lite.mmdb");
ipCountry.lookup("1.0.0.1"); // "AU"
```

### `getClientIp(input)`

The client's IP address, from the one source the app is configured to trust. A pure function,
independent of the database.

**Parameters:**

- `input` ([`ClientIpInput`](#clientipinput))

**Returns:** `string | null`. The address comes back as the source gives it, so an IPv4 client
on a dual-stack socket is `"::ffff:1.2.3.4"`. `lookup()` accepts that.

It is `null` when the source has no value, or when the value is not exactly one valid IP
address: a header sent twice, a list, an address with a port. No other source is tried.

**Throws** a `TypeError` when `source` is not one of
[`CLIENT_IP_SOURCES`](#client_ip_sources). That is a mistake in the config, not in a request.

**Example:**

```ts
// Node's http
getClientIp({ remoteAddress: req.socket.remoteAddress });
getClientIp({ source: "x-real-ip", headers: req.headers });

// a web-standard Request
getClientIp({ source: "cf-connecting-ip", headers: request.headers });
```

## Types

### `IpCountry`

```ts
interface IpCountry {
	lookup(ip: string | null | undefined): string | null;
	readonly buildDate: Date;
	close(): void;
}
```

- `lookup(ip)`: the uppercase ISO 3166-1 alpha-2 code, or `null`. Synchronous, never throws.
    - `null` for an address the database does not know, for a private, loopback or link-local
      one, and for anything that is not an IP address, `null` and `undefined` included. The text
      has to be the address alone: `" 1.2.3.4"` and `"1.2.3.4:80"` are not IP addresses.
    - An IPv4-mapped IPv6 address (`::ffff:1.2.3.4`) gives the same result as the IPv4 one.
- `buildDate`: when the data being served was built. It changes with a reload.
- `close()`: stops watching the file. Lookups keep working on the data already loaded.

### `IpCountryOptions`

```ts
interface IpCountryOptions {
	watch?: boolean;
	onReload?: (buildDate: Date) => void;
	onReloadError?: (error: Error) => void;
}
```

- `watch`: load the file again when it is replaced. Default: `true`. The file is checked every 5
  seconds. The watching does not keep the process alive.
- `onReload`: called after a replaced file was loaded.
- `onReloadError`: called when a replaced file could not be used, or when the file is gone. The
  old data stays in use, and the watching goes on, so the next good file is loaded.

A reload accepts exactly what a creation accepts. The library itself logs nothing, so without
`onReloadError` the only sign of a failed reload is a `buildDate` that gets old. An exception
thrown in a callback is not caught.

### `ClientIpInput`

```ts
interface ClientIpInput {
	source?: ClientIpSource;
	headers?: RequestHeaders;
	remoteAddress?: string | null;
}
```

- `source`: the one source to trust. Default: `"socket"`.
- `headers`: read only when `source` names a header.
- `remoteAddress`: the socket's remote address. Read only when `source` is `"socket"`.

### `ClientIpSource`

```ts
type ClientIpSource = "socket" | "cf-connecting-ip" | "x-real-ip";
```

Which one is right for which deployment: [README](README.md#client-ip-choose-one-source).

### `RequestHeaders`

A web-standard `Headers` object, or Node's `req.headers`. The names in a plain object have to be
lowercase, as Node makes them.

## Constants

### `CLIENT_IP_SOURCES`

`["socket", "cf-connecting-ip", "x-real-ip"]`. Use it to check the config when the app starts:

```ts
const source = process.env.CLIENT_IP_SOURCE as ClientIpSource;
if (!CLIENT_IP_SOURCES.includes(source)) throw new Error("Bad CLIENT_IP_SOURCE");
```
