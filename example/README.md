# Example

One [demino](https://github.com/marianmeres/demino) server and one page made with
[vanilla-ui](https://github.com/marianmeres/vanilla-ui). There is no build step: an import map
points at the packages in `node_modules`.

```sh
pnpm install
pnpm run example # http://127.0.0.1:21500
```

It runs on IPinfo's 100-network sample from the tests, so only addresses from 1.0.0.0 to
1.6.227.255 have a country. Your own address is `127.0.0.1`, which has none.

- `server.ts`: one instance per process, running without a database, checking the config at the
  start, a health check
- `public/index.html`: the page, and the link to IPinfo that the licence of the data asks for
- `public/app.js`: the names and flags, made from the code in the browser with
  `Intl.DisplayNames`

## Things to try

**A forged header.** Send a forged address from the page. The server trusts the socket, so
nothing changes. Then let it trust a header, and send it again:

```sh
CLIENT_IP_SOURCE=x-real-ip pnpm run example
```

Now the page can be in any country it likes. That is what happens to a real app that trusts a
header its clients can reach.

**The full database.** Download it with the [script for hosts](../host/ipinfo-lite.sh) and the
token of your IPinfo account, and:

```sh
IPINFO_TOKEN=... IPINFO_DIR=/path/to host/ipinfo-lite.sh
IP_COUNTRY_DB=/path/to/ipinfo_lite.mmdb pnpm run example
```

**A replaced file.** Rename another file over the database while the server runs. Within 5
seconds the server logs a reload, or, for a corrupt file, that it stays on the old data.

The variables can also be in `.env`, see [.env.example](../.env.example).
