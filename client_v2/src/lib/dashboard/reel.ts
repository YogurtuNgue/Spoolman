// Geometry and paint for the dashboard's spool "reels": a spool seen from the side, its
// rim painted in the filament's color and the wound filament drawn as a disc whose AREA
// tracks the net filament left, so a half-used spool looks half as full as a new one does
// on the shelf (radius alone would make it look far emptier than it is).

export type Finish = 'basic' | 'matte' | 'silk' | 'translucent' | 'glow';

/** A filament's finish, read from its name the way most vendors spell it. */
export function finishOf(name: string): Finish {
	if (/\bsilk/i.test(name)) return 'silk';
	if (/\bmatte?\b/i.test(name)) return 'matte';
	if (/\btrans(lucent|parent)?\b|\bclear\b/i.test(name)) return 'translucent';
	if (/\bglow\b/i.test(name)) return 'glow';
	return 'basic';
}

/** Clamp a remaining/initial ratio to [0, 1]; an unknown initial weight reads as full. */
export function fillFraction(remaining: number, initial: number): number {
	if (!(initial > 0)) return 1;
	return Math.max(0, Math.min(1, remaining / initial));
}

/**
 * Radius of the wound filament for a fill fraction, between the hub (`hub`) and the largest
 * wound radius (`max`). Area-proportional: r² = hub² + f·(max² − hub²).
 */
export function woundRadius(fraction: number, hub: number, max: number): number {
	const f = Math.max(0, Math.min(1, fraction));
	return Math.sqrt(hub * hub + f * (max * max - hub * hub));
}

function hex(c: string): string {
	return c.startsWith('#') ? c : `#${c}`;
}

/** The rim/base paint: one color, or a color wheel for multi-color filaments. */
export function basePaint(colors: string[] | undefined): string {
	const list = (colors ?? []).filter(Boolean).map(hex);
	if (list.length === 0) return '#808080';
	if (list.length === 1) return list[0];
	return `conic-gradient(${[...list, list[0]].join(', ')})`;
}

const GROOVES =
	'repeating-radial-gradient(circle at center, rgba(0,0,0,0.16) 0 1px, rgba(255,255,255,0.05) 1px 2px, transparent 2px 4px)';

const SHEEN: Record<Finish, string> = {
	silk: 'conic-gradient(from 30deg, rgba(255,255,255,0) 0deg, rgba(255,255,255,0.55) 45deg, rgba(255,255,255,0) 100deg, rgba(255,255,255,0) 190deg, rgba(255,255,255,0.4) 230deg, rgba(255,255,255,0) 290deg)',
	matte: 'linear-gradient(rgba(0,0,0,0.06), rgba(0,0,0,0.06))',
	translucent: 'radial-gradient(circle at 34% 28%, rgba(255,255,255,0.32), rgba(255,255,255,0) 46%)',
	glow: 'radial-gradient(circle at 34% 28%, rgba(255,255,255,0.32), rgba(255,255,255,0) 46%)',
	basic: 'radial-gradient(circle at 34% 28%, rgba(255,255,255,0.32), rgba(255,255,255,0) 46%)'
};

/** CSS background for the wound filament: finish sheen over grooves over the color. */
export function woundPaint(colors: string[] | undefined, finish: Finish): string {
	return `${SHEEN[finish]}, ${GROOVES}, ${basePaint(colors)}`;
}

/** Relative luminance (WCAG) of a hex color, 0 (black) … 1 (white). */
export function luminance(color: string): number {
	const n = parseInt(color.replace('#', '').slice(0, 6), 16);
	if (Number.isNaN(n)) return 0.5;
	const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
	});
	return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/** Hue in degrees for sorting by color; greys sort after every hue, dark to light. */
export function hueKey(color: string | undefined): number {
	const n = parseInt((color ?? '808080').replace('#', '').slice(0, 6), 16);
	if (Number.isNaN(n)) return 500;
	const r = ((n >> 16) & 255) / 255;
	const g = ((n >> 8) & 255) / 255;
	const b = (n & 255) / 255;
	const mx = Math.max(r, g, b);
	const d = mx - Math.min(r, g, b);
	if (d < 0.08) return 400 + (1 - mx) * 100;
	const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return (x * 60 + 360) % 360;
}
