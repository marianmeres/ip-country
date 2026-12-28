import assert from "node:assert/strict";
import type { IncomingHttpHeaders } from "node:http";
import { describe, test } from "node:test";
import { CLIENT_IP_SOURCES, type ClientIpSource, getClientIp } from "../src/index.ts";

const SOCKET = "203.0.113.1";
const CLOUDFLARE = "203.0.113.2";
const NGINX = "2001:db8::3";

const node: IncomingHttpHeaders = {
	"cf-connecting-ip": CLOUDFLARE,
	"x-real-ip": NGINX,
	"x-forwarded-for": "203.0.113.4",
};
const web = new Headers(node as Record<string, string>);

/** Both header styles have to give the same result. */
function both(source: ClientIpSource | undefined, headers: Record<string, string>) {
	const input = { source, remoteAddress: SOCKET };
	const fromNode = getClientIp({ ...input, headers });
	const fromWeb = getClientIp({ ...input, headers: new Headers(headers) });
	assert.equal(fromNode, fromWeb);
	return fromNode;
}

describe("getClientIp", () => {
	test("reads the one configured source, in both header styles", () => {
		for (const headers of [node, web]) {
			const input = { headers, remoteAddress: SOCKET };
			assert.equal(getClientIp({ ...input, source: "socket" }), SOCKET);
			assert.equal(
				getClientIp({ ...input, source: "cf-connecting-ip" }),
				CLOUDFLARE,
			);
			assert.equal(getClientIp({ ...input, source: "x-real-ip" }), NGINX);
		}
	});

	test("the default is the socket, whatever headers the client sends", () => {
		for (const headers of [node, web]) {
			assert.equal(getClientIp({ headers, remoteAddress: SOCKET }), SOCKET);
		}
		assert.equal(getClientIp({ remoteAddress: SOCKET }), SOCKET);
	});

	test("a forged header that is not the configured one is ignored", () => {
		const forged = "198.51.100.9";
		assert.equal(both("x-real-ip", { "cf-connecting-ip": forged }), null);
		assert.equal(both("cf-connecting-ip", { "x-real-ip": forged }), null);
		assert.equal(
			both("x-real-ip", { "x-real-ip": NGINX, "cf-connecting-ip": forged }),
			NGINX,
		);
	});

	test("null, not another source, when the configured one has no valid IP", () => {
		assert.equal(both("x-real-ip", {}), null);
		for (const value of [
			"",
			"unknown",
			"1.2.3",
			"1.2.3.4:5678",
			"[2001:db8::3]",
			"1.2.3.4, 5.6.7.8",
		]) {
			assert.equal(both("x-real-ip", { "x-real-ip": value }), null, value);
		}
		assert.equal(getClientIp({ source: "x-real-ip", remoteAddress: SOCKET }), null);
		assert.equal(getClientIp({ headers: node }), null);
		assert.equal(getClientIp({ headers: node, remoteAddress: undefined }), null);
		assert.equal(getClientIp({ headers: node, remoteAddress: "" }), null);
	});

	test("a header sent twice is not a single IP", () => {
		const twice = new Headers();
		twice.append("x-real-ip", "1.2.3.4");
		twice.append("x-real-ip", "5.6.7.8");
		assert.equal(getClientIp({ source: "x-real-ip", headers: twice }), null);
		const list = { "x-real-ip": ["1.2.3.4", "5.6.7.8"] };
		assert.equal(getClientIp({ source: "x-real-ip", headers: list }), null);
	});

	test("the address comes back as the source gives it", () => {
		const mapped = "::ffff:203.0.113.1";
		assert.equal(getClientIp({ remoteAddress: mapped }), mapped);
	});

	test("an unknown source throws, x-forwarded-for included", () => {
		for (const source of ["x-forwarded-for", "X-Real-IP", "", null]) {
			assert.throws(
				() => getClientIp({ source: source as ClientIpSource, headers: node }),
				TypeError,
			);
		}
	});

	test("the sources are listed, so an app can check its config", () => {
		assert.deepEqual(CLIENT_IP_SOURCES, ["socket", "cf-connecting-ip", "x-real-ip"]);
	});
});
