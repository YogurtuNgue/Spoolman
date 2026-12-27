import { getSettings, parseSetting, setSetting } from '$lib/api/settings';

// Dashboard preferences that live on the server, so every browser sees the same board:
//
// - `dashboard_material_order`: the order of the material rows inside a split box.
// - `dashboard_split_locations`: which boxes show one row per material.
// - `restock_list`: the Restock tab's purchase list and the colors hidden from it.
//
// (Box order and the spool order inside each box are the existing `dashboard_groups` /
// `dashboard_spoolorders` settings, read through $lib/dashboard/layout.)

export interface WishItem {
	/**
	 * `f:<filamentId>` for a filament you have had, `c:<n>` for a new color, `x:<id>` for a
	 * color picked from the SpoolmanDB catalog.
	 */
	key: string;
	qty: number;
	/** Preferred manufacturer name; '' means any. */
	vendor: string;
	/** For new and catalog colors. `colors` holds every color of a multi-color filament. */
	custom?: { color: string; name: string; material: string; finish: string; colors?: string[] };
}

export interface RestockList {
	items: WishItem[];
	/** Filament ids the user is not buying again. */
	hidden: string[];
	/** Catalog colors the user is not interested in, kept whole so they can be listed. */
	hiddenCatalog?: HiddenCatalogColor[];
}

export interface HiddenCatalogColor {
	/** SpoolmanDB id. */
	id: string;
	brand: string;
	name: string;
	material: string;
	colors: string[];
}

const DEFAULT_MATERIALS = ['PLA', 'PLA+', 'PETG', 'TPU', 'ABS', 'ASA'];

class DashboardPrefs {
	loaded = $state(false);
	materialOrder = $state<string[]>(DEFAULT_MATERIALS);
	splitLocations = $state<string[]>([]);
	restock = $state<RestockList>({ items: [], hidden: [] });

	async load(signal?: AbortSignal): Promise<void> {
		const s = await getSettings(signal);
		const order = parseSetting<string[]>(s.dashboard_material_order, []);
		this.materialOrder = order.length ? order : DEFAULT_MATERIALS;
		this.splitLocations = parseSetting<string[]>(s.dashboard_split_locations, []);
		const r = parseSetting<Partial<RestockList>>(s.restock_list, {});
		this.restock = { items: r.items ?? [], hidden: r.hidden ?? [], hiddenCatalog: r.hiddenCatalog ?? [] };
		this.loaded = true;
	}

	/** Materials in display order: the saved order, then any others alphabetically. */
	orderMaterials(present: Iterable<string>): string[] {
		const have = new Set(present);
		const known = this.materialOrder.filter((m) => have.has(m));
		const rest = [...have].filter((m) => !this.materialOrder.includes(m)).sort((a, b) => a.localeCompare(b));
		return [...known, ...rest];
	}

	setMaterialOrder(visible: string[]): void {
		// Keep materials not on screen right now in their saved places after the visible ones.
		const rest = this.materialOrder.filter((m) => !visible.includes(m));
		this.materialOrder = [...visible, ...rest];
		save('dashboard_material_order', this.materialOrder);
	}

	isSplit(location: string): boolean {
		return this.splitLocations.includes(location);
	}

	toggleSplit(location: string): void {
		this.splitLocations = this.isSplit(location)
			? this.splitLocations.filter((l) => l !== location)
			: [...this.splitLocations, location];
		save('dashboard_split_locations', this.splitLocations);
	}

	renameLocation(from: string, to: string): void {
		if (!this.isSplit(from)) return;
		this.splitLocations = this.splitLocations.map((l) => (l === from ? to : l));
		save('dashboard_split_locations', this.splitLocations);
	}

	setRestock(next: RestockList): void {
		this.restock = next;
		save('restock_list', next);
	}
}

function save(key: string, value: unknown): void {
	setSetting(key, value).catch((e) => console.error(`Failed to save ${key}`, e));
}

export const dashboardPrefs = new DashboardPrefs();
