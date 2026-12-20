import type { Filament, Spool } from '$lib/types';

// The arithmetic behind the dashboard's Report and Restock tabs, kept free of Svelte so it
// can be tested on its own. Everything works on `Row`s: a spool joined with its filament
// and manufacturer name.

export interface Row {
	spool: Spool;
	filament: Filament;
	vendor: string;
}

/** What a spool cost: its own price, else its filament's. 0 or unset means unknown. */
export function priceOf(row: Row): number | undefined {
	const p = row.spool.price ?? row.filament.price;
	return p && p > 0 ? p : undefined;
}

/**
 * Filament drawn from a spool, capped at its initial weight. Spoolman can record more used
 * than the spool held (a re-weigh that counted the empty spool, a refill), and counting that
 * as consumption would overstate both grams and money.
 */
export function consumedOf(spool: Spool): number {
	const used = Math.max(0, spool.usedWeight);
	return spool.initial > 0 ? Math.min(used, spool.initial) : used;
}

/** Money spent on the part of a spool already used: price × share consumed. */
export function spentOf(row: Row): number {
	const p = priceOf(row);
	if (!p || !(row.spool.initial > 0)) return 0;
	return (p * consumedOf(row.spool)) / row.spool.initial;
}

/** Used up: archived, or at 0 g. */
export function isUsedUp(spool: Spool): boolean {
	return spool.archived || spool.remaining <= 0;
}

// --- color families ------------------------------------------------------------

export const COLOR_FAMILIES = [
	'Black',
	'White',
	'Gray',
	'Red',
	'Orange',
	'Yellow',
	'Green',
	'Teal',
	'Blue',
	'Purple',
	'Pink',
	'Brown',
	'Multi'
] as const;
export type ColorFamily = (typeof COLOR_FAMILIES)[number];

/** A representative swatch per family, for legends and bars. */
export const FAMILY_SWATCH: Record<ColorFamily, string> = {
	Black: '#111111',
	White: '#f4f4f4',
	Gray: '#8e9089',
	Red: '#e0303a',
	Orange: '#ff8a1f',
	Yellow: '#f6d21c',
	Green: '#2fae4a',
	Teal: '#00b1b7',
	Blue: '#2a62d8',
	Purple: '#7a5ccf',
	Pink: '#f06ea0',
	Brown: '#7a4a2a',
	Multi: 'linear-gradient(135deg, #0047bb, #bb22a3)'
};

export function colorFamily(colors: string[]): ColorFamily {
	if (colors.length > 1) return 'Multi';
	const n = parseInt((colors[0] ?? '808080').replace('#', '').slice(0, 6), 16);
	if (Number.isNaN(n)) return 'Gray';
	const r = ((n >> 16) & 255) / 255;
	const g = ((n >> 8) & 255) / 255;
	const b = (n & 255) / 255;
	const mx = Math.max(r, g, b);
	const d = mx - Math.min(r, g, b);
	const s = mx ? d / mx : 0;
	if (s < 0.18 || d < 0.1) return mx < 0.22 ? 'Black' : mx > 0.85 ? 'White' : 'Gray';
	let h = (mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
	h = (h + 360) % 360;
	if ((h < 45 || h >= 345) && mx < 0.5) return 'Brown';
	if (h < 15 || h >= 345) return s < 0.35 ? 'Pink' : 'Red';
	if (h < 40) return 'Orange';
	if (h < 70) return 'Yellow';
	if (h < 165) return 'Green';
	if (h < 200) return 'Teal';
	if (h < 255) return 'Blue';
	if (h < 290) return 'Purple';
	return 'Pink';
}

function rgb(color: string): [number, number, number] {
	const n = parseInt(color.replace('#', '').slice(0, 6), 16) || 0;
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Perceptual-ish distance between two colors ("redmean"); 0 … ~765. */
export function colorDistance(a: string, b: string): number {
	const x = rgb(a);
	const y = rgb(b);
	const rm = (x[0] + y[0]) / 2;
	return Math.sqrt(
		(2 + rm / 256) * (x[0] - y[0]) ** 2 + 4 * (x[1] - y[1]) ** 2 + (2 + (255 - rm) / 256) * (x[2] - y[2]) ** 2
	);
}

/** Colors this close count as "similar" when looking for a stand-in from another brand. */
export const SIMILAR_DISTANCE = 140;

// --- per-filament stock --------------------------------------------------------

export interface FilamentStock {
	filament: Filament;
	vendor: string;
	/** Net grams left across this filament's active spools. */
	stock: number;
	/** Active spools never drawn from. */
	sealed: number;
	/** Spools archived or at 0 g. */
	usedUp: number;
	/** Every spool of this filament, archived included. */
	spools: Spool[];
	/** ISO timestamp of the latest use of any of its spools. */
	lastUsed?: string;
}

export function stockByFilament(rows: Row[]): FilamentStock[] {
	const by = new Map<string, FilamentStock>();
	for (const r of rows) {
		let e = by.get(r.filament.id);
		if (!e) {
			e = { filament: r.filament, vendor: r.vendor, stock: 0, sealed: 0, usedUp: 0, spools: [] };
			by.set(r.filament.id, e);
		}
		const s = r.spool;
		e.spools.push(s);
		if (!s.archived && s.remaining > 0) {
			e.stock += s.remaining;
			if (s.unused) e.sealed++;
		}
		if (isUsedUp(s)) e.usedUp++;
		if (s.lastUsed && (!e.lastUsed || s.lastUsed > e.lastUsed)) e.lastUsed = s.lastUsed;
	}
	return [...by.values()];
}

/** Same material, close color, with stock: the other-brand stand-ins for `of`. */
export function similarOnHand(of: FilamentStock, all: FilamentStock[], limit = 2): FilamentStock[] {
	const c = of.filament.colors[0];
	if (!c) return [];
	return all
		.filter(
			(o) =>
				o !== of &&
				o.stock > 0 &&
				o.filament.material === of.filament.material &&
				o.filament.colors[0] !== undefined &&
				colorDistance(o.filament.colors[0], c) < SIMILAR_DISTANCE
		)
		.sort((a, b) => colorDistance(a.filament.colors[0], c) - colorDistance(b.filament.colors[0], c))
		.slice(0, limit);
}

// --- prices for the purchase list -------------------------------------------------

export interface PricePoint {
	vendor: string;
	material: string;
	filamentId: string;
	price: number;
	/** When the spool behind this price was registered (ISO), for "most recent". */
	at: string;
}

/** Every known price, newest first. */
export function pricePoints(rows: Row[]): PricePoint[] {
	const out: PricePoint[] = [];
	for (const r of rows) {
		const p = priceOf(r);
		if (!p) continue;
		out.push({
			vendor: r.vendor,
			material: r.filament.material,
			filamentId: r.filament.id,
			price: p,
			at: r.spool.registered ?? ''
		});
	}
	return out.sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? 1 : -1));
}

function median(xs: number[]): number | undefined {
	if (!xs.length) return undefined;
	const a = [...xs].sort((x, y) => x - y);
	const mid = Math.floor(a.length / 2);
	return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

export interface Quote {
	price: number;
	/** True when no price was ever paid for this exact color (and brand). */
	estimate: boolean;
}

/**
 * Price to expect for one spool on the purchase list.
 *
 * - A filament already bought, with no other brand preferred: the last price paid for it.
 * - Otherwise an estimate: the last price paid for the same material from the preferred
 *   brand, else the median of each brand's last price for that material, else the median
 *   of everything. Undefined when nothing has a price at all.
 */
export function quote(
	points: PricePoint[],
	want: { filamentId?: string; vendor?: string; material: string },
	preferredVendor?: string
): Quote | undefined {
	if (want.filamentId && (!preferredVendor || preferredVendor === want.vendor)) {
		const hit = points.find((p) => p.filamentId === want.filamentId);
		if (hit) return { price: hit.price, estimate: false };
	}
	if (preferredVendor) {
		const hit = points.find((p) => p.material === want.material && p.vendor === preferredVendor);
		if (hit) return { price: hit.price, estimate: true };
	}
	const lastPerVendor = new Map<string, number>();
	for (const p of points) {
		if (p.material === want.material && !lastPerVendor.has(p.vendor)) lastPerVendor.set(p.vendor, p.price);
	}
	const byMaterial = median([...lastPerVendor.values()]);
	if (byMaterial !== undefined) return { price: byMaterial, estimate: true };
	const any = median(points.map((p) => p.price));
	return any === undefined ? undefined : { price: any, estimate: true };
}
