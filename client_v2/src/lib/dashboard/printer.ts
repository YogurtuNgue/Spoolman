import type { Spool } from '$lib/types';

// What is loaded in the printer, as SpoolmanSync (github.com/gibz104/SpoolmanSync) records it.
//
// SpoolmanSync assigns a spool to an AMS tray by writing the tray's Home Assistant id into
// the spool's `active_tray` extra field, JSON-encoded, and clears the field when the tray
// is emptied. The id ends in `_tray_<n>` for an AMS slot or `_external_spool` for the
// external holder, e.g. `A1_03900D670425383_AMS_03C06A662901781_tray_2`. Older setups may
// store a `sensor.` entity id instead; that still ends the same way.

export const ACTIVE_TRAY_FIELD = 'active_tray';

export interface TraySlot {
	/** Stable identity: `ams:<unit>:<n>` or `external`. */
	id: string;
	kind: 'ams' | 'external';
	/** AMS slot number, 1-based; undefined for the external holder. */
	slot?: number;
	/** Which AMS unit, when the id names one ('' if it doesn't). */
	unit: string;
	spool?: Spool;
}

export interface ParsedTray {
	kind: 'ams' | 'external';
	slot?: number;
	unit: string;
}

/** Decode a spool's `active_tray` value; undefined when unset or empty. */
export function trayOf(spool: Spool): string | undefined {
	const raw = spool.extra?.[ACTIVE_TRAY_FIELD];
	if (raw === undefined || raw === null) return undefined;
	let value: unknown = raw;
	try {
		value = JSON.parse(raw);
	} catch {
		// Stored unencoded by something other than SpoolmanSync; use as is.
	}
	if (typeof value !== 'string') return undefined;
	const trimmed = value.trim();
	return trimmed === '' ? undefined : trimmed;
}

export function parseTray(id: string): ParsedTray | undefined {
	if (/external_spool$/i.test(id) || /_ext(ernal)?$/i.test(id)) return { kind: 'external', unit: '' };
	const m = /(?:_ams_([^_]+))?_tray_(\d+)$/i.exec(id);
	if (!m) return undefined;
	return { kind: 'ams', slot: Number(m[2]), unit: m[1] ?? '' };
}

/** Printer model prefix of a tray id ("A1", "P1S", …) when the id starts with one. */
export function printerModel(id: string): string | undefined {
	const m = /^(?:sensor\.)?([a-z0-9]+)_/i.exec(id);
	if (!m) return undefined;
	const model = m[1].toUpperCase();
	return /^[A-Z]\d|^X1|^P1|^A1|^H2/.test(model) ? model : undefined;
}

const AMS_SLOTS = 4;

function newer(a: Spool, b: Spool): Spool {
	const at = (s: Spool) => (s.lastUsed ? Date.parse(s.lastUsed) : 0);
	if (at(a) !== at(b)) return at(a) > at(b) ? a : b;
	return a.id > b.id ? a : b;
}

/**
 * The printer's slots with the spool in each. Archived spools are ignored: SpoolmanSync
 * leaves the tray on a spool archived while loaded, and that spool is no longer there.
 * When two spools claim one slot, the one used most recently wins.
 *
 * Every AMS unit seen gets all four slots, empty or not; with none seen, one unit's four
 * empty slots are shown. The external holder only appears while something is in it.
 */
export function printerSlots(spools: Spool[]): { slots: TraySlot[]; model?: string } {
	const units = new Map<string, Map<number, Spool>>();
	let external: Spool | undefined;
	let model: string | undefined;
	for (const s of spools) {
		if (s.archived) continue;
		const id = trayOf(s);
		if (!id) continue;
		const tray = parseTray(id);
		if (!tray) continue;
		model ??= printerModel(id);
		if (tray.kind === 'external') {
			external = external ? newer(external, s) : s;
			continue;
		}
		const unit = units.get(tray.unit) ?? new Map<number, Spool>();
		units.set(tray.unit, unit);
		const held = unit.get(tray.slot!);
		unit.set(tray.slot!, held ? newer(held, s) : s);
	}
	if (units.size === 0) units.set('', new Map());

	const slots: TraySlot[] = [];
	for (const [unit, held] of units) {
		const count = Math.max(AMS_SLOTS, ...held.keys());
		for (let n = 1; n <= count; n++) {
			slots.push({ id: `ams:${unit}:${n}`, kind: 'ams', slot: n, unit, spool: held.get(n) });
		}
	}
	if (external) slots.push({ id: 'external', kind: 'external', unit: '', spool: external });
	return { slots, model };
}
