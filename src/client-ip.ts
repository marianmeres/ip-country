import { isIP } from "node:net";

/**
 * Where a client IP can come from. Exactly one of them is right for a deployment:
 *
 * - `"socket"`: the app is directly exposed. The only one a client cannot forge.
 * - `"cf-connecting-ip"`: behind Cloudflare, and only if the origin accepts traffic
 *   solely from Cloudflare.
 * - `"x-real-ip"`: behind your own nginx, which sets it from `$remote_addr`.
 */
export const CLIENT_IP_SOURCES = ["socket", "cf-connecting-ip", "x-real-ip"] as const;

/** One of {@link CLIENT_IP_SOURCES}. */
export type ClientIpSource = (typeof CLIENT_IP_SOURCES)[number];

/** Request headers: a web-standard `Headers` object, or Node's `req.headers`. */
export type RequestHeaders =
	| { get(name: string): string | null }
	| { [name: string]: string | string[] | undefined };

/** What {@link getClientIp} reads. */
export interface ClientIpInput {
	/** The one source this deployment trusts. Default: `"socket"`. */
	source?: ClientIpSource;
	/** The request headers. Read only when `source` names a header. */
	headers?: RequestHeaders;
	/** The socket's remote address. Read only when `source` is `"socket"`. */
	remoteAddress?: string | null;
}

/**
 * The client's IP address from the one configured source, as that source gives it.
 *
 * `null` when the source has no value, or one that is not a single valid IP address. No
 * other source is tried then, because a client can send any header it likes.
 *
 * @throws {TypeError} when `source` is not one of {@link CLIENT_IP_SOURCES}
 *
 * @example
 * ```ts
 * getClientIp({ remoteAddress: req.socket.remoteAddress });
 * getClientIp({ source: "x-real-ip", headers: req.headers });
 * ```
 */
export function getClientIp(input: ClientIpInput): string | null {
	const { source = "socket", headers, remoteAddress } = input;
	if (!CLIENT_IP_SOURCES.includes(source)) {
		const known = CLIENT_IP_SOURCES.join(", ");
		throw new TypeError(`Unknown client IP source "${source}", use one of: ${known}`);
	}
	const value = source === "socket" ? remoteAddress : readHeader(headers, source);
	return typeof value === "string" && isIP(value) ? value : null;
}

function readHeader(headers: RequestHeaders | undefined, name: string): unknown {
	if (typeof headers?.get === "function") return headers.get(name);
	return (headers as Record<string, unknown> | undefined)?.[name];
}
