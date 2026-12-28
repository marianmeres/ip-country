// The example app as a whole: a real server, real sockets, on a port the OS picks.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";

const SERVER = join(import.meta.dirname, "../example/server.ts");
const FORGED = { "x-real-ip": "1.0.0.1", "cf-connecting-ip": "1.0.0.1" };

/** Starts the server and resolves with its address, or rejects when it does not start. */
function start(env: Record<string, string>) {
	const child = spawn(process.execPath, [SERVER], {
		env: { PATH: process.env.PATH, PORT: "0", ...env },
		stdio: ["ignore", "pipe", "pipe"],
	});
	const origin = new Promise<string>((resolve, reject) => {
		let output = "";
		for (const stream of [child.stdout, child.stderr]) {
			stream.setEncoding("utf8").on("data", (chunk: string) => {
				output += chunk;
				const url = output.match(/listening on (http:\S+:\d+)/)?.[1];
				if (url) resolve(url);
			});
		}
		child.once("close", (code) => reject(new Error(`exit code ${code}: ${output}`)));
	});
	return { child, origin };
}

async function stop(child: ChildProcess): Promise<number | null> {
	child.kill("SIGTERM");
	const [code] = await once(child, "close");
	return code;
}

for (const source of ["socket", "x-real-ip"]) {
	describe(`the example, trusting ${source}`, () => {
		let child: ChildProcess;
		let origin: string;

		before(async () => {
			const started = start({ CLIENT_IP_SOURCE: source });
			child = started.child;
			origin = await started.origin;
		});
		after(async () => {
			assert.equal(await stop(child), 0, "exits cleanly while the file is watched");
		});

		const get = async (path: string, headers = {}) =>
			(await fetch(origin + path, { headers })).json();

		test("/api/me uses that source and no other", async () => {
			const local = { ip: "127.0.0.1", country: null, source };
			const nothing = { ip: null, country: null, source };
			const forged = { ip: "1.0.0.1", country: "AU", source };
			const socket = source === "socket";
			assert.deepEqual(await get("/api/me"), socket ? local : nothing);
			assert.deepEqual(await get("/api/me", FORGED), socket ? local : forged);
		});

		test("/api/lookup and /api/health", async () => {
			const lookup = (ip: string) =>
				get(`/api/lookup?ip=${encodeURIComponent(ip)}`);
			assert.deepEqual(await lookup("1.0.16.1"), { ip: "1.0.16.1", country: "JP" });
			assert.deepEqual(await lookup("nonsense"), { ip: "nonsense", country: null });
			assert.deepEqual(await get("/api/lookup"), { ip: null, country: null });
			const { buildDate } = (await get("/api/health")) as { buildDate: string };
			assert.equal(buildDate, "2026-12-27T08:05:49.000Z");
		});

		test("the page and everything it loads", async () => {
			for (const path of [
				"/",
				"/app.js",
				"/app.css",
				"/vendor/vanilla/dist/mod.js",
				"/vendor/vanilla-ui/dist/mod.js",
				"/vendor/vanilla-ui/components/base.css",
				"/vendor/vanilla-ui/components/toast.html",
			]) {
				const res = await fetch(origin + path);
				await res.arrayBuffer();
				assert.equal(res.status, 200, path);
			}
		});
	});
}

test("the example runs without a database, and refuses a wrong source", async () => {
	const { child, origin } = start({ IP_COUNTRY_DB: "/nowhere/ip.mmdb" });
	const res = await fetch(`${await origin}/api/health`);
	assert.deepEqual(await res.json(), { buildDate: null, stale: true, sample: false });
	assert.equal(await stop(child), 0);

	const wrong = start({ CLIENT_IP_SOURCE: "x-forwarded-for" });
	await assert.rejects(wrong.origin, /CLIENT_IP_SOURCE is one of/);
});
