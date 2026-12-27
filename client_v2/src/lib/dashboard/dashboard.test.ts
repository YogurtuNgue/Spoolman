import { describe, expect, it } from 'vitest';
import type { Filament, Spool } from '$lib/types';
import { fillFraction, finishOf, woundRadius, basePaint, hueKey } from './reel';
import { parseTray, printerSlots, trayOf, printerModel } from './printer';
import { catalogColors, lineOf, ownedMatcher } from './catalog';
import type { ExternalFilament } from '$lib/api/external';
import {
	colorFamily,
	consumedOf,
	priceOf,
	pricePoints,
	quote,
	similarOnHand,
	spentOf,
	stockByFilament,
	type Row
} from './stats';

function spool(over: Partial<Spool> = {}): Spool {
	return {
		id: 1,
		filamentId: '1',
		unused: false,
		remaining: 500,
		initial: 1000,
		usedWeight: 500,
		location: 'Box 1',
		lot: '',
		firstUsedLabel: '',
		lastUsedLabel: '',
		registeredLabel: '',
		archived: false,
		comment: '',
		tags: [],
		extra: {},
		...over
	};
}

function filament(over: Partial<Filament> = {}): Filament {
	return {
		id: '1',
		vendorId: '1',
		name: 'Black',
		material: 'PLA',
		colors: ['000000'],
		diameter: 1.75,
		density: 1.24,
		nozzleTemp: 0,
		bedTemp: 0,
		weight: 1000,
		price: 0,
		comment: '',
		registeredLabel: '',
		tags: [],
		extra: {},
		...over
	};
}

const tray = (id: string) => ({ active_tray: JSON.stringify(id) });

describe('reel', () => {
	it('reads finishes from names', () => {
		expect(finishOf('Silk+ Pink')).toBe('silk');
		expect(finishOf('Matte Ivory White')).toBe('matte');
		expect(finishOf('Translucent Red')).toBe('translucent');
		expect(finishOf('Glow Green')).toBe('glow');
		expect(finishOf('PETG Basic')).toBe('basic');
	});
	it('fills by area between hub and max', () => {
		expect(woundRadius(0, 10, 40)).toBe(10);
		expect(woundRadius(1, 10, 40)).toBe(40);
		expect(woundRadius(0.5, 10, 40)).toBeCloseTo(Math.sqrt(100 + 0.5 * 1500));
	});
	it('clamps the fill fraction', () => {
		expect(fillFraction(1200, 1000)).toBe(1);
		expect(fillFraction(-5, 1000)).toBe(0);
		expect(fillFraction(10, 0)).toBe(1);
	});
	it('paints multi-color as a wheel', () => {
		expect(basePaint(['ff0000'])).toBe('#ff0000');
		expect(basePaint(['ff0000', '00ff00'])).toBe('conic-gradient(#ff0000, #00ff00, #ff0000)');
	});
	it('sorts greys after hues', () => {
		expect(hueKey('ff0000')).toBeLessThan(hueKey('0000ff'));
		expect(hueKey('808080')).toBeGreaterThan(360);
	});
});

describe('printer', () => {
	it('decodes and parses SpoolmanSync tray ids', () => {
		expect(trayOf(spool({ extra: tray('A1_X_AMS_Y_tray_3') }))).toBe('A1_X_AMS_Y_tray_3');
		expect(trayOf(spool({ extra: { active_tray: '""' } }))).toBeUndefined();
		expect(parseTray('A1_X_AMS_Y_tray_3')).toEqual({ kind: 'ams', slot: 3, unit: 'Y' });
		expect(parseTray('sensor.a1_tray_2')).toEqual({ kind: 'ams', slot: 2, unit: '' });
		expect(parseTray('A1_X_external_spool')).toEqual({ kind: 'external', unit: '' });
		expect(parseTray('something else')).toBeUndefined();
		expect(printerModel('A1_03900D_AMS_03C_tray_1')).toBe('A1');
	});

	it('shows four empty AMS slots and an empty external one when nothing is loaded', () => {
		const { slots } = printerSlots([]);
		expect(slots.map((s) => s.id)).toEqual(['ams::1', 'ams::2', 'ams::3', 'ams::4', 'external']);
		expect(slots.every((s) => !s.spool)).toBe(true);
	});

	it('places spools, ignores archived ones and fills the external slot', () => {
		const a = spool({ id: 1, extra: tray('A1_P_AMS_U_tray_2') });
		const stale = spool({ id: 2, archived: true, extra: tray('A1_P_AMS_U_tray_1') });
		const ext = spool({ id: 3, extra: tray('A1_P_external_spool') });
		const { slots, model } = printerSlots([a, stale, ext]);
		expect(model).toBe('A1');
		expect(slots.find((s) => s.slot === 2)?.spool?.id).toBe(1);
		expect(slots.find((s) => s.slot === 1)?.spool).toBeUndefined();
		expect(slots.at(-1)?.kind).toBe('external');
		expect(slots.at(-1)?.spool?.id).toBe(3);
	});

	it('keeps the most recently used spool when two claim a slot', () => {
		const old = spool({ id: 5, lastUsed: '2026-01-01T00:00:00Z', extra: tray('A1_P_AMS_U_tray_1') });
		const recent = spool({ id: 4, lastUsed: '2026-02-01T00:00:00Z', extra: tray('A1_P_AMS_U_tray_1') });
		expect(printerSlots([old, recent]).slots[0].spool?.id).toBe(4);
	});
});

describe('stats', () => {
	const row = (s: Partial<Spool>, f: Partial<Filament> = {}, vendor = 'Bambu Lab'): Row => ({
		spool: spool(s),
		filament: filament(f),
		vendor
	});

	it('caps consumption at the initial weight and prices the used share', () => {
		expect(consumedOf(spool({ usedWeight: 1700 }))).toBe(1000);
		const r = row({ usedWeight: 250, price: 20 });
		expect(priceOf(r)).toBe(20);
		expect(spentOf(r)).toBe(5);
		expect(priceOf(row({}, { price: 0 }))).toBeUndefined();
		expect(priceOf(row({}, { price: 18 }))).toBe(18);
	});

	it('groups colors into families', () => {
		expect(colorFamily(['000000'])).toBe('Black');
		expect(colorFamily(['FFFFFF'])).toBe('White');
		expect(colorFamily(['00AE42'])).toBe('Green');
		expect(colorFamily(['6E1F1F'])).toBe('Brown');
		expect(colorFamily(['0047BB', 'BB22A3'])).toBe('Multi');
	});

	it('totals stock per filament and finds similar colors of the same material', () => {
		const rows = [
			row({ id: 1, archived: true, remaining: 0 }, { id: '1', colors: ['FFFFFF'], name: 'Pure White' }),
			row({ id: 2, remaining: 300 }, { id: '2', colors: ['FAFAFA'], name: 'White Hyper' }, 'Creality'),
			row({ id: 3, remaining: 900, unused: true }, { id: '3', colors: ['FFFFFF'], material: 'PETG' })
		];
		const stock = stockByFilament(rows);
		const pure = stock.find((s) => s.filament.id === '1')!;
		expect(pure.stock).toBe(0);
		expect(pure.usedUp).toBe(1);
		expect(similarOnHand(pure, stock).map((s) => s.filament.id)).toEqual(['2']);
	});

	it('quotes last price paid, then estimates', () => {
		const rows = [
			row({ id: 1, price: 20, registered: '2026-01-01' }, { id: 'a' }),
			row({ id: 2, price: 22, registered: '2026-03-01' }, { id: 'a' }),
			row({ id: 3, price: 14, registered: '2026-02-01' }, { id: 'b' }, 'Creality'),
			row({ id: 4, price: 6, registered: '2026-02-01' }, { id: 'c', material: 'PETG' }, 'Kingroon')
		];
		const pts = pricePoints(rows);
		expect(quote(pts, { filamentId: 'a', vendor: 'Bambu Lab', material: 'PLA' })).toEqual({
			price: 22,
			estimate: false
		});
		expect(quote(pts, { filamentId: 'a', vendor: 'Bambu Lab', material: 'PLA' }, 'Creality')).toEqual({
			price: 14,
			estimate: true
		});
		expect(quote(pts, { material: 'PLA' })).toEqual({ price: 18, estimate: true });
		expect(quote(pts, { material: 'TPU' })).toEqual({ price: 17, estimate: true });
		expect(quote([], { material: 'PLA' })).toBeUndefined();
	});
});

describe('catalog', () => {
	const ext = (over: Partial<ExternalFilament>): ExternalFilament => ({
		id: 'bambulab_pla_x_1000_175_n',
		manufacturer: 'Bambu Lab',
		name: 'Jade White',
		material: 'PLA',
		density: 1.24,
		weight: 1000,
		diameter: 1.75,
		color_hex: 'FFFFFF',
		...over
	});

	it('reads the product line from the color name', () => {
		expect(lineOf(ext({ name: 'Jade White' }))).toBe('Basic');
		expect(lineOf(ext({ name: 'Dark Gray' }))).toBe('Basic');
		expect(lineOf(ext({ name: 'Matte Ivory White' }))).toBe('Matte');
		expect(lineOf(ext({ name: 'Silk+ Gold' }))).toBe('Silk+');
		expect(lineOf(ext({ name: 'Silk Pink' }))).toBe('Silk');
		expect(lineOf(ext({ name: 'Onyx Black Sparkle' }))).toBe('Sparkle');
		expect(lineOf(ext({ name: 'Red Granite', pattern: 'marble' }))).toBe('Marble');
		expect(lineOf(ext({ name: 'Silk Neon City (Blue-Magenta)' }))).toBe('Silk Multi-Color');
		expect(lineOf(ext({ name: 'Dusk Glare', color_hexes: ['FF0000', '0000FF'] }))).toBe('Multi-Color');
		expect(lineOf(ext({ name: 'Support for PLA/PETG Black' }))).toBe('Support');
	});

	it('treats a color as had by SpoolmanDB id or by brand, material and name', () => {
		const rows: Row[] = [
			{
				spool: spool({ id: 1, filamentId: '1', archived: true, remaining: 0 }),
				filament: filament({
					id: '1',
					name: 'Matte Charcoal',
					externalId: 'bambulab_pla_mattecharcoal_1000_175_n'
				}),
				vendor: 'Bambu Lab'
			},
			{
				spool: spool({ id: 2, filamentId: '2' }),
				filament: filament({ id: '2', name: 'Cyan' }),
				vendor: 'Bambu Lab'
			}
		];
		const owned = ownedMatcher(stockByFilament(rows));
		expect(owned(ext({ id: 'bambulab_pla_mattecharcoal_1000_175_n', name: 'Charcoal' }))).toBe(true);
		expect(owned(ext({ id: 'other', name: 'cyan' }))).toBe(true);
		expect(owned(ext({ id: 'other', name: 'Cyan', material: 'PETG' }))).toBe(false);
		expect(owned(ext({ id: 'other', name: 'Plum' }))).toBe(false);
	});

	it('gives catalog colors as bare hex', () => {
		expect(catalogColors(ext({ color_hex: '#00AE42' }))).toEqual(['00AE42']);
		expect(catalogColors(ext({ color_hexes: ['0047BB', 'BB22A3'] }))).toEqual(['0047BB', 'BB22A3']);
	});
});
