import type { ExternalFilament } from '$lib/api/external';
import type { FilamentStock } from './stats';

// The Restock tab's "Colors You've Never Had": a brand's colors from SpoolmanDB that you
// have never had a spool of. SpoolmanDB has no product-line field, so the line (Basic,
// Matte, Silk+, …) is read from the color name and the entry's pattern.

/** Name prefixes that name a product line, longest first so "Silk+" wins over "Silk". */
const LINE_PREFIXES = [
	'Support for PLA/PETG',
	'Support for PLA',
	'Tough+',
	'Silk+',
	'Silk',
	'Matte',
	'Translucent',
	'Glow',
	'Lite',
	'Pure',
	'Palette',
	'Aero',
	'HF'
];
/** Name suffixes that name a product line. */
const LINE_SUFFIXES = ['Sparkle', 'Galaxy', 'Metallic'];

export const BASIC_LINE = 'Basic';

/** The product line a catalog color belongs to, e.g. "Matte" or "Silk Multi-Color". */
export function lineOf(ext: Pick<ExternalFilament, 'name' | 'color_hexes' | 'pattern'>): string {
	const name = ext.name.trim();
	let line = BASIC_LINE;
	for (const p of LINE_PREFIXES) {
		if (name.startsWith(p + ' ')) {
			line = p.startsWith('Support') ? 'Support' : p;
			break;
		}
	}
	if (line === BASIC_LINE) {
		const suffix = LINE_SUFFIXES.find((s) => name.endsWith(' ' + s));
		if (suffix) line = suffix;
		else if (ext.pattern) line = ext.pattern.charAt(0).toUpperCase() + ext.pattern.slice(1);
	}
	const multi = (ext.color_hexes?.length ?? 0) > 1 || /\(.+-.+\)$/.test(name);
	if (multi) line = line === BASIC_LINE ? 'Multi-Color' : `${line} Multi-Color`;
	return line;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Whether a catalog color is one you have had: a filament with at least one spool, archived
 * included, imported from that SpoolmanDB entry, or with the same brand, material and name.
 */
export function ownedMatcher(stock: FilamentStock[]): (ext: ExternalFilament) => boolean {
	const ids = new Set<string>();
	const names = new Set<string>();
	for (const s of stock) {
		if (s.filament.externalId) ids.add(s.filament.externalId);
		names.add(`${norm(s.vendor)}|${norm(s.filament.material)}|${norm(s.filament.name)}`);
	}
	return (ext) =>
		ids.has(ext.id) || names.has(`${norm(ext.manufacturer)}|${norm(ext.material)}|${norm(ext.name)}`);
}

/** Colors of a catalog entry, as bare hex strings like the rest of the dashboard uses. */
export function catalogColors(ext: Pick<ExternalFilament, 'color_hex' | 'color_hexes'>): string[] {
	if (ext.color_hexes?.length) return ext.color_hexes.map((h) => h.replace(/^#/, ''));
	return ext.color_hex ? [ext.color_hex.replace(/^#/, '')] : [];
}
