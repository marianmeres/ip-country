import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, mock, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import { createIpCountry, type IpCountryOptions } from "../src/index.ts";
import { buildMmdb } from "./mmdb.ts";

const SAMPLE = join(import.meta.dirname, "fixtures/ipinfo_lite_sample.mmdb");

const OLD = new Date("2026-01-01T00:00:00Z");
const NEW = new Date("2026-01-02T00:00:00Z");

let dir: string;
let files = 0;

before(async () => {
	dir = await mkdtemp(join(tmpdir(), "ip-country-"));
});
after(() => rm(dir, { recursive: true, force: true }));

/** Writes a new database file and returns its path. */
async function fileOf(content: Buffer | string): Promise<string> {
	const path = join(dir, `${++files}.mmdb`);
	await writeFile(path, content);
	return path;
}

/** What the README tells cron to do: a temporary file, renamed over the live one. */
async function replace(path: string, content: Buffer | string): Promise<void> {
	await writeFile(`${path}.tmp`, content);
	await rename(`${path}.tmp`, path);
}

/** A database that says `code` for 1.2.3.0/24. */
function dbOf(code: string, buildDate: Date): Buffer {
	return buildMmdb({ networks: { "1.2.3.0/24": { country_code: code } }, buildDate });
}

/** Long enough for reloads that are already running to end: it does the same work, 5 times. */
async function settle(path: string): Promise<void> {
	for (let i = 0; i < 5; i++) await createIpCountry(path, { watch: false });
}

describe("lookup", () => {
	test("IPinfo's own sample", async () => {
		const ipCountry = await createIpCountry(SAMPLE, { watch: false });
		assert.equal(ipCountry.lookup("1.0.0.1"), "AU");
		assert.equal(ipCountry.lookup("1.0.1.255"), "CN");
		assert.equal(ipCountry.lookup("1.0.16.1"), "JP");
		assert.equal(ipCountry.lookup("1.0.128.1"), "TH");
		assert.equal(ipCountry.lookup("::ffff:1.0.0.1"), "AU");
		assert.equal(ipCountry.lookup("8.8.8.8"), null);
		assert.equal(ipCountry.buildDate.toISOString(), "2026-12-27T08:05:49.000Z");
	});

	test("IPv4 and IPv6", async () => {
		const path = await fileOf(
			buildMmdb({
				networks: {
					"1.2.3.0/24": { country: "Slovakia", country_code: "SK" },
					"2001:db8:1::/48": { country: "Austria", country_code: "AT" },
				},
			}),
		);
		const ipCountry = await createIpCountry(path, { watch: false });
		assert.equal(ipCountry.lookup("1.2.3.0"), "SK");
		assert.equal(ipCountry.lookup("1.2.3.255"), "SK");
		assert.equal(ipCountry.lookup("1.2.4.0"), null);
		assert.equal(ipCountry.lookup("2001:db8:1::1"), "AT");
		assert.equal(ipCountry.lookup("2001:DB8:1:ffff:ffff:ffff:ffff:ffff"), "AT");
		assert.equal(ipCountry.lookup("2001:db8:2::1"), null);
	});

	test("an IPv4-mapped IPv6 address is the IPv4 address, in every spelling", async () => {
		// the tree has no ::ffff:0:0/96 branch, so this does not depend on the database
		const ipCountry = await createIpCountry(await fileOf(dbOf("SK", OLD)), {
			watch: false,
		});
		for (const ip of [
			"::ffff:1.2.3.4",
			"::FFFF:1.2.3.4",
			"::ffff:102:304",
			"0:0:0:0:0:ffff:1.2.3.4",
		]) {
			assert.equal(ipCountry.lookup(ip), "SK", ip);
		}
		assert.equal(ipCountry.lookup("::ffff:9.9.9.9"), null);
	});

	test("null for anything that is not an IP address", async () => {
		const ipCountry = await createIpCountry(await fileOf(dbOf("SK", OLD)), {
			watch: false,
		});
		const values = [
			"",
			" ",
			"abc",
			"1.2.3",
			"1.2.3.256",
			"01.2.3.4",
			" 1.2.3.4",
			"1.2.3.4:80",
			"1.2.3.4/24",
			"1.2.3.4, 1.2.3.5",
			"[::1]",
			":::",
			null,
			undefined,
			// what an untyped caller could pass
			16909060,
			{},
			["1.2.3.4"],
		];
		for (const value of values) {
			assert.equal(ipCountry.lookup(value as string), null, JSON.stringify(value));
		}
	});

	test("null for private, loopback and link-local, even if the database has them", async () => {
		const path = await fileOf(
			buildMmdb({
				networks: {
					"0.0.0.0/1": { country_code: "SK" },
					"8000::/1": { country_code: "AT" },
				},
			}),
		);
		const ipCountry = await createIpCountry(path, { watch: false });
		assert.equal(ipCountry.lookup("8.8.8.8"), "SK");
		assert.equal(ipCountry.lookup("9000::1"), "AT");
		for (const ip of [
			"10.0.0.1",
			"127.0.0.1",
			"127.255.255.255",
			"169.254.1.1",
			"172.16.0.1",
			"172.31.255.255",
			"192.168.1.1",
			"::ffff:10.0.0.1",
			"::ffff:127.0.0.1",
			"::1",
			"fc00::1",
			"fd12:3456::1",
			"fe80::1",
			"fe80::1%eth0",
		]) {
			assert.equal(ipCountry.lookup(ip), null, ip);
		}
	});

	test("null for a record without a usable country code", async () => {
		const path = await fileOf(
			buildMmdb({
				networks: {
					"1.0.0.0/24": { country_code: "SK" },
					"2.0.0.0/24": { asn: "AS1" },
					"3.0.0.0/24": { country_code: "" },
					"4.0.0.0/24": { country_code: "Slovakia" },
				},
			}),
		);
		const ipCountry = await createIpCountry(path, { watch: false });
		assert.equal(ipCountry.lookup("1.0.0.1"), "SK");
		assert.equal(ipCountry.lookup("2.0.0.1"), null);
		assert.equal(ipCountry.lookup("3.0.0.1"), null);
		assert.equal(ipCountry.lookup("4.0.0.1"), null);
	});

	test("null, not an exception, for a damaged record", async () => {
		const path = await fileOf(
			buildMmdb({
				networks: { "1.0.0.0/24": { country_code: "SK" } },
				broken: ["2.0.0.0/24"],
			}),
		);
		const ipCountry = await createIpCountry(path, { watch: false });
		assert.equal(ipCountry.lookup("1.0.0.1"), "SK");
		assert.equal(ipCountry.lookup("2.0.0.1"), null);
	});
});

describe("creation rejects", () => {
	test("a missing file, with the original error as the cause", async () => {
		const path = join(dir, "missing.mmdb");
		await assert.rejects(createIpCountry(path), (error: Error) => {
			assert.ok(error.message.includes(path));
			assert.equal((error.cause as NodeJS.ErrnoException).code, "ENOENT");
			return true;
		});
	});

	test("every kind of unusable file", async () => {
		const sample = await readFile(SAMPLE);
		const unusable: Record<string, Buffer | string> = {
			"an empty file": "",
			"an error page saved as the database":
				"<html><body>403 Forbidden</body></html>",
			"a cut-off download": sample.subarray(0, sample.length / 2),
			"a lost beginning": sample.subarray(1000),
			"a zeroed beginning": Buffer.concat([
				Buffer.alloc(1500),
				sample.subarray(1500),
			]),
			"a gzipped database": gzipSync(sample),
			"a database with another schema": buildMmdb({
				networks: { "1.2.3.0/24": { country: "SK" } },
			}),
		};
		for (const [name, content] of Object.entries(unusable)) {
			await assert.rejects(
				createIpCountry(await fileOf(content)),
				/^Error: Cannot load the IP database/,
				name,
			);
		}
	});
});

describe("watching", { timeout: 20_000 }, () => {
	/** The real `fs.watchFile`, only polling faster than its default of 5 s. */
	before(() => {
		const original = fs.watchFile as (...args: unknown[]) => fs.StatWatcher;
		mock.method(fs, "watchFile", (path: string, options: object, listener: unknown) =>
			original(path, { ...options, interval: 10 }, listener),
		);
	});
	after(() => mock.restoreAll());

	/** An instance whose reloads can be awaited one by one. */
	async function watched(path: string, options: IpCountryOptions = {}) {
		const events: (Date | Error)[] = [];
		let wake = () => {};
		const push = (event: Date | Error) => {
			events.push(event);
			wake();
		};
		const ipCountry = await createIpCountry(path, {
			onReload: push,
			onReloadError: push,
			...options,
		});
		return {
			ipCountry,
			async next(): Promise<Date | Error> {
				if (events.length === 0) await new Promise<void>((done) => (wake = done));
				return events.shift() as Date | Error;
			},
		};
	}

	test("a replaced file is served without a restart", async () => {
		const path = await fileOf(dbOf("SK", OLD));
		const { ipCountry, next } = await watched(path);
		assert.equal(ipCountry.lookup("1.2.3.4"), "SK");
		assert.deepEqual(ipCountry.buildDate, OLD);

		await replace(path, dbOf("CZ", NEW));
		assert.deepEqual(await next(), NEW);
		assert.equal(ipCountry.lookup("1.2.3.4"), "CZ");
		assert.deepEqual(ipCountry.buildDate, NEW);
		ipCountry.close();
	});

	test("a corrupt or missing replacement keeps the old data, and a good one recovers", async () => {
		const path = await fileOf(dbOf("SK", OLD));
		const { ipCountry, next } = await watched(path);

		const bad = [
			"not a database",
			dbOf("CZ", NEW).subarray(0, 100),
			buildMmdb({ networks: { "1.2.3.0/24": { country: "CZ" } } }),
		];
		for (const content of bad) {
			await replace(path, content);
			assert.match(String(await next()), /^Error: Cannot load the IP database/);
			assert.equal(ipCountry.lookup("1.2.3.4"), "SK");
			assert.deepEqual(ipCountry.buildDate, OLD);
		}

		await rm(path);
		assert.match(String(await next()), /ENOENT/);
		assert.equal(ipCountry.lookup("1.2.3.4"), "SK");

		await replace(path, dbOf("CZ", NEW));
		assert.deepEqual(await next(), NEW);
		assert.equal(ipCountry.lookup("1.2.3.4"), "CZ");
		ipCountry.close();
	});

	test("the callbacks are optional", async () => {
		const path = await fileOf(dbOf("SK", OLD));
		const silent = await createIpCountry(path);
		const { ipCountry, next } = await watched(path);
		await replace(path, "not a database");
		await next();
		await replace(path, dbOf("CZ", NEW));
		// it has nobody to tell when it is done, so there is nothing to await
		while (silent.lookup("1.2.3.4") !== "CZ") await setTimeout(5);
		silent.close();
		ipCountry.close();
	});

	test("close() stops the watching, and lookups go on", async () => {
		const path = await fileOf(dbOf("SK", OLD));
		const closed = await watched(path);
		const witness = await watched(path);
		closed.ipCountry.close();
		closed.ipCountry.close(); // harmless

		await replace(path, dbOf("CZ", NEW));
		await witness.next(); // by now the closed one would have noticed too
		await settle(path);
		assert.equal(witness.ipCountry.lookup("1.2.3.4"), "CZ");
		assert.equal(closed.ipCountry.lookup("1.2.3.4"), "SK");
		assert.deepEqual(closed.ipCountry.buildDate, OLD);
		witness.ipCountry.close();
	});

	test("watch: false never looks at the file again", async () => {
		const path = await fileOf(dbOf("SK", OLD));
		const unwatched = await createIpCountry(path, { watch: false });
		const witness = await watched(path);
		await replace(path, dbOf("CZ", NEW));
		await witness.next();
		await settle(path);
		assert.equal(unwatched.lookup("1.2.3.4"), "SK");
		witness.ipCountry.close();
	});
});

describe("overlapping reloads", () => {
	/** Creates an instance and returns the listener it registered, to call it by hand. */
	async function withListener(path: string, onReload: () => void) {
		let changed = () => {};
		const { mock: calls } = mock.method(fs, "watchFile", (...args: unknown[]) => {
			changed = args[2] as () => void;
		});
		const ipCountry = await createIpCountry(path, { onReload });
		calls.restore();
		return { ipCountry, changed };
	}

	test("only the latest one counts", async () => {
		const path = await fileOf(dbOf("SK", OLD));
		const onReload = mock.fn();
		const { changed } = await withListener(path, onReload);
		changed();
		changed();
		await settle(path);
		assert.equal(onReload.mock.callCount(), 1);
	});

	test("close() drops one that is still running", async () => {
		const path = await fileOf(dbOf("SK", OLD));
		const onReload = mock.fn();
		const { ipCountry, changed } = await withListener(path, onReload);
		await replace(path, dbOf("CZ", NEW));
		changed();
		ipCountry.close();
		await settle(path);
		assert.equal(onReload.mock.callCount(), 0);
		assert.equal(ipCountry.lookup("1.2.3.4"), "SK");
	});
});

test("watching does not keep the process alive", async () => {
	const entry = new URL("../src/index.ts", import.meta.url).href;
	const script = `
		import { createIpCountry } from ${JSON.stringify(entry)};
		const ipCountry = await createIpCountry(${JSON.stringify(SAMPLE)});
		console.log(ipCountry.lookup("1.0.0.1"));
	`;
	// rejects if the process has to be killed, or exits with an error
	const { stdout } = await promisify(execFile)(
		process.execPath,
		["--input-type=module", "--eval", script],
		{ timeout: 10_000 },
	);
	assert.equal(stdout, "AU\n");
});
