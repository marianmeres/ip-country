import fs from "node:fs";
import { BlockList, isIP, isIPv4, SocketAddress } from "node:net";
import { type Response as MaxmindRecord, open, type Reader } from "maxmind";

/** Options of {@link createIpCountry}. */
export interface IpCountryOptions {
	/**
	 * Load the file again when it is replaced. The watching never keeps the process
	 * alive on its own. Default: `true`.
	 */
	watch?: boolean;
	/** Called after a replaced file was loaded, with the build date of the new data. */
	onReload?: (buildDate: Date) => void;
	/**
	 * Called when a replaced file could not be used, or is gone. The old data is still
	 * being served.
	 */
	onReloadError?: (error: Error) => void;
}

/** A loaded database. Create one per process: it holds the whole file in memory. */
export interface IpCountry {
	/**
	 * The country of an IPv4 or IPv6 address, as an uppercase ISO 3166-1 alpha-2 code.
	 * `null` for everything else: an unknown, private or loopback address, and any value
	 * that is not an IP address. Never throws.
	 */
	lookup(ip: string | null | undefined): string | null;
	/** When the data being served was built. An old date means the updates stopped. */
	readonly buildDate: Date;
	/** Stops watching the file. Lookups keep working on the data already loaded. */
	close(): void;
}

/**
 * Loads an IPinfo Lite database (MMDB) and returns the lookup instance.
 *
 * Rejects when the file is missing, corrupt, or has no country codes where IPinfo Lite
 * has them. Nothing is watched then, so a file that appears later needs a new call.
 *
 * @example
 * ```ts
 * const ipCountry = await createIpCountry("/data/ipinfo/ipinfo_lite.mmdb");
 * ipCountry.lookup("1.0.0.1"); // "AU"
 * ipCountry.lookup("127.0.0.1"); // null
 * ```
 */
export async function createIpCountry(
	path: string,
	options: IpCountryOptions = {},
): Promise<IpCountry> {
	const { watch = true, onReload, onReloadError } = options;
	let reader = await load(path);

	// Only the latest reload may touch the state: an earlier one that finishes late is
	// dropped, and so is one that is still running when `close()` is called.
	let latest = 0;

	async function reload(): Promise<void> {
		const current = ++latest;
		let next: Reader<MaxmindRecord>;
		try {
			next = await load(path);
		} catch (error) {
			if (current === latest) onReloadError?.(error as Error);
			return;
		}
		if (current !== latest) return;
		reader = next;
		onReload?.(next.metadata.buildEpoch);
	}

	const onChange = () => void reload();

	// Polling (every 5 s), not `fs.watch()`: it follows the path rather than the inode, so
	// it survives a rename over the file, and it works on mounted directories.
	if (watch) fs.watchFile(path, { persistent: false }, onChange);

	return {
		lookup(ip) {
			const address = publicAddress(ip);
			if (address === null) return null;
			try {
				return countryCode(reader.get(address));
			} catch {
				// a damaged record deep in a file that otherwise loads
				return null;
			}
		},
		get buildDate() {
			return reader.metadata.buildEpoch;
		},
		close() {
			latest++;
			fs.unwatchFile(path, onChange);
		},
	};
}

/** Reads and checks a database file. Creation and reload accept exactly the same files. */
async function load(path: string): Promise<Reader<MaxmindRecord>> {
	try {
		const reader = await open(path);
		if (!hasCountryCodes(reader)) throw new Error("No country codes found in it");
		return reader;
	} catch (cause) {
		const reason = cause instanceof Error ? cause.message : String(cause);
		throw new Error(`Cannot load the IP database "${path}": ${reason}`, { cause });
	}
}

/**
 * The country code in a database record. The only place that knows the provider's schema:
 * in IPinfo Lite `country_code` is the code, and `country` is the full name.
 */
function countryCode(record: unknown): string | null {
	const code = (record as { country_code?: unknown } | null)?.country_code;
	return typeof code === "string" && /^[A-Z]{2}$/.test(code) ? code : null;
}

/**
 * Whether the database answers with country codes at all. The parser alone also accepts a
 * file with a damaged beginning and a database with another schema, and every lookup in
 * those would quietly be `null`.
 *
 * Walks the IPv4 networks from 0.0.0.0 up. A good database has a code within the first
 * few, so the limit only bounds the walk through a bad one.
 */
function hasCountryCodes(reader: Reader<MaxmindRecord>): boolean {
	let address = 0;
	for (let i = 0; i < 1000 && address < 2 ** 32; i++) {
		const octets = [24, 16, 8, 0].map((shift) => (address >>> shift) & 255);
		const [record, prefixLength] = reader.getWithPrefixLength(octets.join("."));
		if (countryCode(record)) return true;
		address += 2 ** (32 - prefixLength);
	}
	return false;
}

/** Private, loopback and link-local networks: they have no country, whatever the data says. */
const NON_PUBLIC = new BlockList();
NON_PUBLIC.addSubnet("10.0.0.0", 8, "ipv4");
NON_PUBLIC.addSubnet("127.0.0.0", 8, "ipv4");
NON_PUBLIC.addSubnet("169.254.0.0", 16, "ipv4");
NON_PUBLIC.addSubnet("172.16.0.0", 12, "ipv4");
NON_PUBLIC.addSubnet("192.168.0.0", 16, "ipv4");
NON_PUBLIC.addAddress("::1", "ipv6");
NON_PUBLIC.addSubnet("fc00::", 7, "ipv6");
NON_PUBLIC.addSubnet("fe80::", 10, "ipv6");

/**
 * The address to look up, or `null` when there is nothing to look up. An IPv4-mapped IPv6
 * address, in any of its spellings, comes out as the plain IPv4 one.
 */
function publicAddress(ip: unknown): string | null {
	if (typeof ip !== "string") return null;
	const version = isIP(ip);
	if (version === 0) return null;

	let address = ip;
	if (version === 6) {
		// the canonical text: no zone id, and a mapped address always as ::ffff:1.2.3.4
		address = new SocketAddress({ address: ip, family: "ipv6" }).address;
		const mapped = address.replace(/^::ffff:/, "");
		if (isIPv4(mapped)) address = mapped;
	}
	return NON_PUBLIC.check(address, isIPv4(address) ? "ipv4" : "ipv6") ? null : address;
}
