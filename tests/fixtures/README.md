# Test fixtures

`ipinfo_lite_sample.mmdb` is IPinfo's own 100-network sample of the IPinfo Lite database,
unchanged. It shows that the package reads the real format and field names. It covers
1.0.0.0 to 1.6.227.255 and has no IPv6 networks, so the tests build the other databases they
need with `../mmdb.ts`.

- Source: [ipinfo/sample-database](https://github.com/ipinfo/sample-database), directory
  `IPinfo Lite`, downloaded on 2026-12-28
- Author: [IPinfo](https://ipinfo.io)
- Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), the licence of that
  repository. The full database is CC BY-SA 4.0.

Nothing here is published to npm.
