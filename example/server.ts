/**
 * The example: one demino server, one page, no build step.
 *
 *   run:  pnpm run example
 *   open: http://127.0.0.1:21500
 *
 *   /api/me       the caller's IP address and its country
 *   /api/lookup   the country of any address: ?ip=1.0.0.1
 *   /api/health   how old the data is
 *   /vendor/*     vanilla and vanilla-ui straight from node_modules, for the import map
 *   /*            the page, from public/
 *
 * It runs with no account and no token, on IPinfo's 100-network sample from the tests. See
 * README.md next to this file for running it on the full database.
 */

import process, { env } from "node:process";
import { fileURLToPath } from "node:url";
import { createClog } from "@marianmeres/clog";
import { createDeminoClogFrom, demino } from "@marianmeres/demino";
import { serve } from "@marianmeres/demino/node";
// an app imports "@marianmeres/ip-country"
import {
	CLIENT_IP_SOURCES,
	type ClientIpSource,
	createIpCountry,
	getClientIp,
} from "../src/index.ts";

const clog = createClog("ip-country-example");
const DAY = 24 * 60 * 60 * 1000;

// ── Config: the database file and the one trusted client IP source ─────────────────────

const SAMPLE = local("../tests/fixtures/ipinfo_lite_sample.mmdb");
const DB_PATH = env.IP_COUNTRY_DB || SAMPLE;
const PORT = Number(env.PORT || 21500);
const SOURCE = (env.CLIENT_IP_SOURCE || "socket") as ClientIpSource;

// A typo here should stop the start, not fail every request later.
if (!CLIENT_IP_SOURCES.includes(SOURCE)) {
	throw new Error(`CLIENT_IP_SOURCE is one of: ${CLIENT_IP_SOURCES.join(", ")}`);
}

// ── One instance for the whole process ─────────────────────────────────────────────────

// Without a database this app still runs, and every country is unknown. That is the app's
// decision: another one could let the rejection stop the start.
const ipCountry = await createIpCountry(DB_PATH, {
	onReload: (buildDate) =>
		clog.log(`database reloaded, built ${buildDate.toISOString()}`),
	onReloadError: (error) => clog.error(`still on the old data: ${error.message}`),
}).catch((error: Error) => {
	clog.error(`running without countries: ${error.message}`);
	return null;
});

// ── The app ────────────────────────────────────────────────────────────────────────────

const app = demino("", [], { logger: createDeminoClogFrom(clog) });

app.get("/api/me", (req, info) => {
	const ip = getClientIp({
		source: SOURCE,
		headers: req.headers,
		remoteAddress: info.remoteAddr?.hostname,
	});
	return { ip, country: ipCountry?.lookup(ip) ?? null, source: SOURCE };
});

app.get("/api/lookup", (_req, _info, ctx) => {
	const ip = ctx.url.searchParams.get("ip");
	return { ip, country: ipCountry?.lookup(ip) ?? null };
});

app.get("/api/health", () => {
	const buildDate = ipCountry?.buildDate ?? null;
	return {
		buildDate,
		// it is downloaded every week, so this old means that the download is broken
		stale: buildDate === null || Date.now() - buildDate.getTime() > 15 * DAY,
		sample: DB_PATH === SAMPLE,
	};
});

// Both entries are <package>/dist/mod.js. vanilla-ui also loads its components at runtime.
const vanilla = import.meta.resolve("@marianmeres/vanilla");
const vanillaUi = import.meta.resolve("@marianmeres/vanilla-ui");
app.static("/vendor/vanilla/dist", local("./", vanilla));
app.static("/vendor/vanilla-ui/dist", local("./", vanillaUi));
app.static("/vendor/vanilla-ui/components", local("../components/", vanillaUi));

app.static("/", local("./public"));

const server = await serve(app, {
	port: PORT,
	hostname: "127.0.0.1",
	webSockets: false,
	onListen: ({ hostname, port }) => {
		clog.log(`database: ${DB_PATH}`);
		clog.log(`client IP source: ${SOURCE}`);
		clog.log(`listening on http://${hostname}:${port}`);
	},
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => {
		ipCountry?.close();
		void server.shutdown();
	});
}

function local(path: string, base = import.meta.url): string {
	return fileURLToPath(new URL(path, base));
}
