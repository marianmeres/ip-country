/**
 * The page. The server answers with a country code or null, and everything about how a
 * country looks (its name, its flag) is decided here: the package does not do that.
 */

import {
	applyBindings,
	createView,
	delegate,
	fromTemplate,
	loadToast,
	observable,
	refs,
} from "@marianmeres/vanilla-ui";

const createToast = await loadToast();
const toasts = createToast();

const names = new Intl.DisplayNames(["en"], { type: "region" });

/** "AU" → "🇦🇺 Australia" */
function describe(code) {
	if (code === null) return "Unknown country";
	const flag = [...code].map((c) => String.fromCodePoint(c.charCodeAt(0) + 0x1f1a5));
	return `${flag.join("")} ${names.of(code)}`;
}

async function getJson(url, headers) {
	const res = await fetch(url, { headers });
	if (!res.ok) throw new Error(`${url} answered ${res.status}`);
	return res.json();
}

const app = createView((track) => {
	const el = fromTemplate("tpl-app");
	const r = refs(el);

	const me = observable(null); // { ip, country, source, forged }
	const lookups = observable([]); // [{ ip, country }], newest first
	const health = observable(null); // { buildDate, stale, sample }

	/** Any client can send these headers. Only the configured source decides if they count. */
	async function loadMe(forged = null) {
		const headers = forged && { "x-real-ip": forged, "cf-connecting-ip": forged };
		me.set({ ...(await getJson("/api/me", headers ?? {})), forged });
	}

	async function lookup(ip) {
		const answer = await getJson(`/api/lookup?${new URLSearchParams({ ip })}`);
		lookups.update((list) => [answer, ...list].slice(0, 10));
		await loadHealth(); // the file may have been replaced since
	}

	async function loadHealth() {
		health.set(await getJson("/api/health"));
	}

	/** Runs an action, and says so when the server cannot be reached. */
	const run = (promise) =>
		promise.catch((e) => toasts.show(e.message, { variant: "destructive" }));

	const formIp = (form) => new FormData(form).get("ip");

	track(
		delegate(el, {
			forge: (e, form) => {
				e.preventDefault();
				run(loadMe(formIp(form)));
			},
			reset: () => run(loadMe()),
			lookup: (e, form) => {
				e.preventDefault();
				run(lookup(formIp(form)));
			},
			try: (_e, button) => run(lookup(button.dataset.ip)),
		}),
	);

	track(
		me.subscribe((state) => {
			if (!state) return;
			r.myCountry.textContent = describe(state.country);
			r.myIp.textContent = state.ip ?? "no address";
			r.source.textContent = state.source;
			r.forgeHelp.textContent = forgeResult(state);
		}),
	);

	track(
		lookups.subscribe((list) => {
			r.table.hidden = list.length === 0;
			r.rows.replaceChildren(
				...list.map(({ ip, country }) => {
					const row = fromTemplate("tpl-row");
					applyBindings(row, {
						ip,
						code: JSON.stringify(country),
						name: describe(country),
					});
					return row;
				}),
			);
		}),
	);

	track(
		health.subscribe((state) => {
			if (!state) return;
			const built = state.buildDate && new Date(state.buildDate).toLocaleString();
			r.health.textContent = built
				? `Database${state.sample ? " (a sample of 100 networks)" : ""} built ${built}.`
				: "No database is loaded.";
			r.stale.hidden = !(built && state.stale);
		}),
	);

	run(loadMe());
	run(loadHealth());

	return { el };
});

function forgeResult({ forged, ip, source }) {
	if (!forged) {
		return "Goes out as x-real-ip and cf-connecting-ip, which any client can send.";
	}
	if (source === "socket") {
		return `Ignored. The server trusts only the socket, so ${forged} changed nothing.`;
	}
	return ip === null
		? `Refused. ${source} did not carry a valid IP address.`
		: `Accepted, because the server trusts ${source}. This is why only a proxy of yours may be able to reach it.`;
}

document.getElementById("app").replaceChildren(app.el);
