import { inventory } from '$lib/stores/inventory.svelte';
import { spoolSource } from '$lib/api/spoolSource';
import { allPages } from '$lib/api/query';
import { settings } from '$lib/stores/settings.svelte';
import type { Row } from './stats';

// The whole spool collection, archived spools included, for the dashboard tabs.
//
// Status, Report and Restock all look at every spool at once (totals, the printer's slots,
// what was used up), so they load the collection in full rather than page by page. That
// is fine for a home collection of a few hundred spools. Once loaded, the shared cache is
// kept current by the app-wide live sync, so nothing here re-fetches on changes.

const PAGE = 500;

class Collection {
	loaded = $state(false);
	loading = $state(false);
	error = $state('');

	/** Every cached spool joined to its filament and manufacturer; spools whose filament
	 *  isn't cached yet are left out until it is. */
	rows = $derived.by<Row[]>(() => {
		const out: Row[] = [];
		for (const spool of inventory.spools) {
			const filament = inventory.filamentById(spool.filamentId);
			if (!filament) continue;
			const vendor = inventory.vendorOf(filament).name;
			out.push({ spool, filament, vendor: vendor === '?' ? '' : vendor });
		}
		return out;
	});

	active = $derived(this.rows.filter((r) => !r.spool.archived));

	async ensure(): Promise<void> {
		if (this.loaded || this.loading) return;
		this.loading = true;
		this.error = '';
		try {
			await Promise.all([
				spoolSource.listVendors(),
				spoolSource.listFilaments(5000),
				allPages(PAGE, (offset) =>
					spoolSource.listSpools({
						filters: {},
						sort: [{ field: 'id', dir: 'asc' }],
						allowArchived: true,
						limit: PAGE,
						offset,
						lowThreshold: settings.lowThreshold
					})
				)
			]);
			this.loaded = true;
		} catch (e) {
			console.error('Failed to load the spool collection', e);
			this.error = e instanceof Error ? e.message : String(e);
		} finally {
			this.loading = false;
		}
	}
}

export const collection = new Collection();
