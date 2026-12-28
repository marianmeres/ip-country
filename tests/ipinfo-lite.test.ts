// The download script for hosts, against a stand-in server on a port the OS picks.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import { buildMmdb } from "./mmdb.ts";

const SCRIPT = join(import.meta.dirname, "../host/ipinfo-lite.sh");
const LIVE = "ipinfo_lite.mmdb";
const TOKEN = "stand-in-token";

const BEFORE = Buffer.from("the one before");
const DB = buildMmdb({ networks: { "1.2.3.0/24": { country_code: "SK" } } });
const HALF = DB.subarray(0, DB.length / 2);

/** What the server does with a request. `pid` is the process of the script. */
type Answer = (req: IncomingMessage, res: ServerResponse, pid: number) => unknown;

let root: string;

before(async () => {
	root = await mkdtemp(join(tmpdir(), "ipinfo-lite-"));
});
after(() => rm(root, { recursive: true, force: true }));

/** Runs the script over a live file, under the strictest umask, and tells what is left. */
async function run(
	answer: Answer,
	env: Record<string, string> = { IPINFO_TOKEN: TOKEN },
) {
	const dir = await mkdtemp(join(root, "host-"));
	await writeFile(join(dir, LIVE), BEFORE);

	const requests: string[] = [];
	const server = createServer((req, res) => {
		requests.push(req.url ?? "");
		void answer(req, res, child.pid as number);
	}).listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;

	const child = spawn("sh", ["-c", 'umask 077; exec "$0"', SCRIPT], {
		env: {
			PATH: process.env.PATH,
			IPINFO_DIR: dir,
			IPINFO_URL: `http://127.0.0.1:${port}/data/${LIVE}`,
			...env,
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	let output = "";
	for (const stream of [child.stdout, child.stderr]) {
		stream.setEncoding("utf8").on("data", (chunk: string) => {
			output += chunk;
		});
	}
	const [code] = (await once(child, "close")) as [number | null];
	server.close();

	return {
		code,
		output,
		requests,
		files: await readdir(dir),
		live: await readFile(join(dir, LIVE)),
		mode: (await stat(join(dir, LIVE))).mode & 0o777,
	};
}

describe("the download script", { timeout: 30_000 }, () => {
	test("follows the redirect and replaces the live file, readable by everybody", async () => {
		const result = await run((req, res) => {
			if (req.url === "/signed") res.end(DB);
			else res.writeHead(302, { location: "/signed" }).end();
		});
		assert.equal(result.code, 0, result.output);
		assert.deepEqual(result.requests, [`/data/${LIVE}?token=${TOKEN}`, "/signed"]);
		assert.deepEqual(result.live, DB);
		assert.equal(result.mode, 0o644);
		assert.deepEqual(result.files, [LIVE]);
	});

	const failures: Record<string, { code: number; answer: Answer }> = {
		"an error status": {
			code: 22,
			answer: (_req, res) => res.writeHead(403).end("Forbidden"),
		},
		"a page instead of the database": {
			code: 1,
			answer: (_req, res) => res.end("<html><body>Hello</body></html>"),
		},
		"an empty answer": { code: 1, answer: (_req, res) => res.end() },
		"the first half of the database": {
			code: 1,
			answer: (_req, res) => res.end(HALF),
		},
		"a gzipped database": {
			code: 1,
			answer: (_req, res) => res.end(gzipSync(DB)),
		},
		"a connection that breaks in the middle": {
			code: 18,
			answer: (_req, res) => {
				res.writeHead(200, { "content-length": DB.length });
				res.write(HALF, () => res.destroy());
			},
		},
	};
	for (const [name, { code, answer }] of Object.entries(failures)) {
		test(`${name} is a failure, and the one before stays`, async () => {
			const result = await run(answer);
			assert.equal(result.code, code, result.output);
			assert.notEqual(result.output, "", "says why");
			assert.deepEqual(result.live, BEFORE);
			assert.deepEqual(result.files, [LIVE]);
		});
	}

	test("without a token it fails and asks nobody", async () => {
		const envs: Record<string, string>[] = [{}, { IPINFO_TOKEN: "" }];
		for (const env of envs) {
			const result = await run((_req, res) => res.end(DB), env);
			assert.notEqual(result.code, 0);
			assert.match(result.output, /IPINFO_TOKEN/);
			assert.deepEqual(result.requests, []);
			assert.deepEqual(result.live, BEFORE);
		}
	});

	test("the token is not in the list of processes", async () => {
		let processes: string[] = [];
		const { code, output, requests } = await run(async (_req, res, pid) => {
			// curl waits for this answer, so it is in the list now, as a child of the script
			processes = await childrenOf(pid).catch((error) => [String(error)]);
			res.end(DB);
		});
		assert.equal(code, 0, output);
		assert.deepEqual(requests, [`/data/${LIVE}?token=${TOKEN}`]);
		assert.ok(
			processes.some((args) => /\bcurl --config -/.test(args)),
			`curl is not in: ${processes}`,
		);
		for (const args of processes) assert.ok(!args.includes(TOKEN), args);
	});
});

/** The arguments of each direct child of a process. */
async function childrenOf(pid: number): Promise<string[]> {
	const { stdout } = await promisify(execFile)("ps", [
		...["-A", "-ww"],
		...["-o", "ppid=", "-o", "args="],
	]);
	return stdout
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.startsWith(`${pid} `));
}
