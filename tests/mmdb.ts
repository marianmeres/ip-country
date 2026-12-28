/**
 * A minimal MMDB writer, so that a test can state the networks it needs. It writes what
 * the tests use and nothing more: string maps in an IPv6 tree with 32-bit records.
 *
 * Format: https://maxmind.github.io/MaxMind-DB/
 */

import { isIPv4 } from "node:net";

type Value = string | number | bigint | Value[] | { [key: string]: Value };

/** A node's two records: another node, the offset of a data record, or nothing. */
type Child = Node | number | undefined;
type Node = [Child, Child];

export interface MmdbOptions {
	/** `{ "1.2.3.0/24": { country_code: "SK" } }`. The networks must not overlap. */
	networks: Record<string, Record<string, string>>;
	buildDate?: Date;
	/** Networks whose tree entry points behind the end of the data. */
	broken?: string[];
}

export function buildMmdb(options: MmdbOptions): Buffer {
	const {
		networks,
		buildDate = new Date("2026-01-02T03:04:05Z"),
		broken = [],
	} = options;

	const root: Node = [undefined, undefined];
	const data: Buffer[] = [];
	let dataSize = 0;
	for (const [network, record] of Object.entries(networks)) {
		insert(root, network, dataSize);
		const encoded = encode(record);
		data.push(encoded);
		dataSize += encoded.length;
	}
	for (const network of broken) insert(root, network, 0xffffff);

	const nodes: Node[] = [root];
	for (const node of nodes) {
		for (const child of node) if (Array.isArray(child)) nodes.push(child);
	}
	const indexes = new Map(nodes.map((node, index) => [node, index]));
	const tree = Buffer.alloc(nodes.length * 8);
	nodes.forEach((node, index) => {
		node.forEach((child, side) => {
			// the node count itself means "no data"; data offsets start 16 bytes above it
			let value = nodes.length;
			if (Array.isArray(child)) value = indexes.get(child) as number;
			else if (child !== undefined) value += 16 + child;
			tree.writeUInt32BE(value, index * 8 + side * 4);
		});
	});

	return Buffer.concat([
		tree,
		Buffer.alloc(16),
		...data,
		Buffer.from("\xab\xcd\xefMaxMind.com", "latin1"),
		encode({
			binary_format_major_version: 2,
			binary_format_minor_version: 0,
			build_epoch: BigInt(buildDate.getTime() / 1000),
			database_type: "test",
			description: { en: "test" },
			ip_version: 6,
			languages: ["en"],
			node_count: nodes.length,
			record_size: 32,
		}),
	]);
}

function insert(root: Node, network: string, dataOffset: number): void {
	const [ip = "", length] = network.split("/");
	// IPv4 lives in ::/96
	const bits = isIPv4(ip)
		? "0".repeat(96) + bitsOf(ip.split("."), 10, 8)
		: ipv6Bits(ip);
	const prefix = bits.slice(0, isIPv4(ip) ? 96 + Number(length) : Number(length));
	let node = root;
	for (const bit of prefix.slice(0, -1)) {
		const side = Number(bit) as 0 | 1;
		node[side] ??= [undefined, undefined];
		const next = node[side];
		if (!Array.isArray(next)) throw new Error(`${network} overlaps another network`);
		node = next;
	}
	node[Number(prefix.at(-1)) as 0 | 1] = dataOffset;
}

function ipv6Bits(ip: string): string {
	const [head = "", tail = ""] = ip.split("::");
	const left = head.split(":").filter(Boolean);
	const right = tail.split(":").filter(Boolean);
	const zeros = Array(8 - left.length - right.length).fill("0");
	return bitsOf([...left, ...zeros, ...right], 16, 16);
}

function bitsOf(parts: string[], radix: number, width: number): string {
	return parts.map((p) => parseInt(p, radix).toString(2).padStart(width, "0")).join("");
}

function encode(value: Value): Buffer {
	if (typeof value === "string") {
		return Buffer.concat([control(2, Buffer.byteLength(value)), Buffer.from(value)]);
	}
	if (typeof value === "number") {
		const bytes = Buffer.alloc(4);
		bytes.writeUInt32BE(value);
		return Buffer.concat([control(6, 4), bytes]);
	}
	if (typeof value === "bigint") {
		const bytes = Buffer.alloc(8);
		bytes.writeBigUInt64BE(value);
		return Buffer.concat([control(9, 8), bytes]);
	}
	if (Array.isArray(value)) {
		return Buffer.concat([control(11, value.length), ...value.map(encode)]);
	}
	const entries = Object.entries(value);
	return Buffer.concat([
		control(7, entries.length),
		...entries.flatMap(([key, item]) => [encode(key), encode(item)]),
	]);
}

function control(type: number, size: number): Buffer {
	if (size >= 29) throw new Error("Sizes from 29 up are not supported here");
	return Buffer.from(type > 7 ? [size, type - 7] : [(type << 5) | size]);
}
