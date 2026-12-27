<script lang="ts">
	/* eslint-disable svelte/no-navigation-without-resolve -- hrefs come from libraryHref() */
	import Reel from '$components/Reel.svelte';
	import DashboardTabs from '$components/DashboardTabs.svelte';
	import { settings } from '$lib/stores/settings.svelte';
	import { inventory } from '$lib/stores/inventory.svelte';
	import { spoolSource } from '$lib/api/spoolSource';
	import { toasts } from '$lib/stores/toasts.svelte';
	import { libraryHref } from '$lib/library/params';
	import * as m from '$lib/paraglide/messages';
	import { collection } from '$lib/dashboard/collection.svelte';
	import { basePaint } from '$lib/dashboard/reel';
	import { dashboardPrefs, type HiddenCatalogColor, type WishItem } from '$lib/dashboard/prefs.svelte';
	import { catalogColors } from '$lib/dashboard/catalog';
	import type { ExternalFilament } from '$lib/api/external';
	import Catalog from './Catalog.svelte';
	import {
		pricePoints,
		quote,
		similarOnHand,
		stockByFilament,
		type FilamentStock,
		type Quote
	} from '$lib/dashboard/stats';
	import type { Spool } from '$lib/types';

	// The Restock tab: colors used up or running low, and the purchase list you build from
	// them. The list is brand-agnostic (any brand, or a preferred one) and shows what each
	// spool should cost: the last price paid for that color, or an estimate for colors never
	// bought.

	const LOW_KEY = 'spoolman-v2-restock-low';
	let low = $state(400);

	$effect(() => {
		collection.ensure();
		const stored = Number(localStorage.getItem(LOW_KEY));
		if (stored > 0) low = stored;
		const abort = new AbortController();
		const load = () =>
			dashboardPrefs.load(abort.signal).catch((e) => {
				if (!abort.signal.aborted) console.error('Failed to load the restock list', e);
			});
		load();
		// Read the list again when the tab comes back, so an old copy in a tab left open
		// never overwrites changes made elsewhere since.
		const refresh = () => {
			if (document.visibilityState === 'visible') load();
		};
		document.addEventListener('visibilitychange', refresh);
		window.addEventListener('focus', refresh);
		return () => {
			abort.abort();
			document.removeEventListener('visibilitychange', refresh);
			window.removeEventListener('focus', refresh);
		};
	});
	$effect(() => {
		localStorage.setItem(LOW_KEY, String(low));
	});

	let ready = $derived(collection.loaded && dashboardPrefs.loaded);
	let stock = $derived(stockByFilament(collection.rows));
	let hidden = $derived(new Set(dashboardPrefs.restock.hidden));
	let items = $derived(dashboardPrefs.restock.items);
	let points = $derived(pricePoints(collection.rows));

	let gone = $derived(
		stock.filter((s) => s.usedUp > 0 && s.stock <= 0 && !hidden.has(s.filament.id)).sort(byLastUsed)
	);
	let running = $derived(
		stock
			.filter((s) => s.stock > 0 && s.stock < low && s.sealed === 0 && !hidden.has(s.filament.id))
			.sort((a, b) => a.stock - b.stock)
	);
	let empties = $derived(collection.active.filter((r) => r.spool.remaining <= 0));
	let hiddenStock = $derived(stock.filter((s) => hidden.has(s.filament.id)));
	let hiddenCatalog = $derived(dashboardPrefs.restock.hiddenCatalog ?? []);
	let hiddenCatalogIds = $derived(new Set(hiddenCatalog.map((h) => h.id)));
	let hiddenCount = $derived(hiddenStock.length + hiddenCatalog.length);
	let showHidden = $state(false);

	function byLastUsed(a: FilamentStock, b: FilamentStock): number {
		return (b.lastUsed ?? '').localeCompare(a.lastUsed ?? '');
	}

	// --- the list -----------------------------------------------------------------------
	const keyOf = (s: FilamentStock) => `f:${s.filament.id}`;
	let inList = $derived(new Set(items.map((i) => i.key)));

	function save(
		nextItems: WishItem[],
		nextHidden = dashboardPrefs.restock.hidden,
		nextHiddenCatalog: HiddenCatalogColor[] = dashboardPrefs.restock.hiddenCatalog ?? []
	) {
		dashboardPrefs.setRestock({ items: nextItems, hidden: nextHidden, hiddenCatalog: nextHiddenCatalog });
	}
	// Colors from the SpoolmanDB catalog, keyed `x:<id>`. The item keeps the name and colors
	// so the list shows it without the catalog loaded; the catalog's brand is preferred.
	function addCatalog(ext: ExternalFilament, line: string) {
		const k = `x:${ext.id}`;
		if (inList.has(k)) return save(items.filter((i) => i.key !== k));
		const colors = catalogColors(ext);
		save([
			...items,
			{
				key: k,
				qty: 1,
				vendor: ext.manufacturer,
				custom: {
					color: `#${colors[0] ?? '808080'}`,
					colors,
					name: ext.name,
					material: ext.material,
					finish: line
				}
			}
		]);
	}
	function hideCatalog(ext: ExternalFilament) {
		save(
			items.filter((i) => i.key !== `x:${ext.id}`),
			dashboardPrefs.restock.hidden,
			[
				...(dashboardPrefs.restock.hiddenCatalog ?? []),
				{
					id: ext.id,
					brand: ext.manufacturer,
					name: ext.name,
					material: ext.material,
					colors: catalogColors(ext)
				}
			]
		);
	}
	function unhideCatalog(id: string) {
		save(
			items,
			dashboardPrefs.restock.hidden,
			(dashboardPrefs.restock.hiddenCatalog ?? []).filter((h) => h.id !== id)
		);
	}
	function toggleItem(s: FilamentStock) {
		const k = keyOf(s);
		save(inList.has(k) ? items.filter((i) => i.key !== k) : [...items, { key: k, qty: 1, vendor: '' }]);
	}
	function hide(s: FilamentStock) {
		save(
			items.filter((i) => i.key !== keyOf(s)),
			[...dashboardPrefs.restock.hidden, s.filament.id]
		);
	}
	function unhide(s: FilamentStock) {
		save(
			items,
			dashboardPrefs.restock.hidden.filter((id) => id !== s.filament.id)
		);
	}
	function setQty(item: WishItem, qty: number) {
		save(
			qty <= 0
				? items.filter((i) => i.key !== item.key)
				: items.map((i) => (i.key === item.key ? { ...i, qty } : i))
		);
	}
	function setVendor(item: WishItem, vendor: string) {
		save(items.map((i) => (i.key === item.key ? { ...i, vendor } : i)));
	}
	async function archive(spool: Spool) {
		try {
			await spoolSource.setSpoolArchived(spool.id, true);
		} catch (e) {
			toasts.error(e instanceof Error ? e.message : String(e));
		}
	}

	type Line = {
		item: WishItem;
		name: string;
		material: string;
		colors: string[];
		filamentName: string;
		quote?: Quote;
	};
	let lines = $derived.by<Line[]>(() =>
		items.flatMap((item): Line[] => {
			if (item.custom && item.key.startsWith('x:')) {
				const c = item.custom;
				return [
					{
						item,
						name: c.name,
						material: c.material,
						colors: c.colors?.length ? c.colors : [c.color.replace('#', '')],
						filamentName: c.name,
						quote: quote(points, { material: c.material }, item.vendor || undefined)
					}
				];
			}
			if (item.custom) {
				const c = item.custom;
				const label = c.finish && c.finish !== 'Basic' ? `${c.name} · ${c.finish}` : c.name;
				return [
					{
						item,
						name: m['dashboard.restock.newColorName']({ name: label }),
						material: c.material,
						colors: [c.color.replace('#', '')],
						filamentName: `${c.finish} ${c.name}`,
						quote: quote(points, { material: c.material }, item.vendor || undefined)
					}
				];
			}
			const s = stock.find((x) => keyOf(x) === item.key);
			if (!s) return [];
			return [
				{
					item,
					name: m['dashboard.restock.likeName']({ name: `${s.vendor} ${s.filament.name}`.trim() }),
					material: s.filament.material,
					colors: s.filament.colors,
					filamentName: s.filament.name,
					quote: quote(
						points,
						{ filamentId: s.filament.id, vendor: s.vendor, material: s.filament.material },
						item.vendor || undefined
					)
				}
			];
		})
	);
	let byMaterial = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local, not reactive state
		const groups = new Map<string, Line[]>();
		for (const l of lines) groups.set(l.material, [...(groups.get(l.material) ?? []), l]);
		return dashboardPrefs.orderMaterials(groups.keys()).map((mat) => {
			const ls = groups.get(mat)!;
			return {
				material: mat,
				lines: ls,
				subtotal: ls.reduce((a, l) => a + (l.quote?.price ?? 0) * l.item.qty, 0)
			};
		});
	});
	let count = $derived(lines.reduce((a, l) => a + l.item.qty, 0));
	let total = $derived(byMaterial.reduce((a, g) => a + g.subtotal, 0));
	let vendors = $derived(
		[
			...new Set([...inventory.vendors.map((v) => v.name), ...items.map((i) => i.vendor).filter(Boolean)])
		].sort((a, b) => a.localeCompare(b))
	);

	// --- new colors ----------------------------------------------------------------------
	let adding = $state(false);
	let form = $state({ color: '#6ec6ff', name: '', material: 'PLA', finish: 'Basic' });
	function addCustom(e: SubmitEvent) {
		e.preventDefault();
		const name = form.name.trim() || m['dashboard.restock.newColorDefault']();
		save([...items, { key: `c:${Date.now()}`, qty: 1, vendor: '', custom: { ...form, name } }]);
		form = { ...form, name: '' };
		adding = false;
	}
	let knownMaterials = $derived(
		dashboardPrefs.orderMaterials(
			new Set([...collection.rows.map((r) => r.filament.material), 'PLA', 'PETG', 'TPU'])
		)
	);

	// --- export --------------------------------------------------------------------------------
	function asText(): string {
		const out: string[] = [];
		for (const g of byMaterial) {
			out.push(`${g.material}`);
			for (const l of g.lines) {
				const brand = l.item.vendor || m['dashboard.restock.anyBrand']();
				const price = l.quote
					? ` · ${settings.formatPrice(l.quote.price * l.item.qty)}${l.quote.estimate ? ' (est.)' : ''}`
					: '';
				out.push(`  ${l.item.qty} × ${l.name} — ${brand}${price}`);
			}
		}
		out.push(`${m['dashboard.restock.total']()}: ${count} · ${settings.formatPrice(total)}`);
		return out.join('\n');
	}
	async function copyText() {
		try {
			await navigator.clipboard.writeText(asText());
			toasts.success(m['dashboard.restock.copied']());
		} catch (e) {
			console.error('Copy failed', e);
		}
	}
	function exportCsv() {
		const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
		const rows = [['Material', 'Color', 'Brand', 'Quantity', 'Unit price', 'Estimate', 'Line total']];
		for (const l of lines) {
			rows.push([
				l.material,
				l.name,
				l.item.vendor || 'Any',
				String(l.item.qty),
				l.quote ? l.quote.price.toFixed(2) : '',
				l.quote?.estimate ? 'yes' : 'no',
				l.quote ? (l.quote.price * l.item.qty).toFixed(2) : ''
			]);
		}
		const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = 'spoolman-purchase-list.csv';
		a.click();
		URL.revokeObjectURL(a.href);
	}

	const dateLabel = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : '—');
	const gramsLeft = (g: number) =>
		m['dashboard.restock.left']({ grams: Math.round(Math.max(0, g)).toLocaleString() });
</script>

<svelte:head>
	<title>{m['dashboard.tabs.restock']()} · {m['dashboard.dashboard']()}</title>
</svelte:head>

{#snippet card(s: FilamentStock, meta: string)}
	{@const similar = similarOnHand(s, stock)}
	<li class="card">
		<a class="reel-col" href={libraryHref('filament', s.filament.id)} aria-label={s.filament.name}>
			<Reel colors={s.filament.colors} name={s.filament.name} fraction={1} size={84} />
			<span class="left">{gramsLeft(s.stock)}</span>
		</a>
		<div class="body">
			<span class="who">{s.vendor}<span class="dim">&nbsp;· {s.filament.material}</span></span>
			<span class="what">{s.filament.name}</span>
			<span class="meta">{meta}</span>
			{#if similar.length}
				<span class="similar">
					{m['dashboard.restock.similar']()}
					{#each similar as o (o.filament.id)}
						<span class="sim"
							><span class="dot" style="background:{basePaint(o.filament.colors)}"></span>{o.vendor}
							{o.filament.name} · {Math.round(o.stock)} g</span
						>
					{/each}
				</span>
			{/if}
			<div class="actions">
				<button class="btn" class:primary={!inList.has(keyOf(s))} onclick={() => toggleItem(s)}>
					{inList.has(keyOf(s)) ? m['dashboard.restock.onList']() : m['dashboard.restock.add']()}
				</button>
				<button class="btn" onclick={() => hide(s)}>{m['dashboard.restock.notAgain']()}</button>
			</div>
		</div>
	</li>
{/snippet}

<div class="page scroll-y">
	<div class="wrap">
		<DashboardTabs />

		{#if collection.error}
			<p class="note error">{m['dashboard.loadError']({ error: collection.error })}</p>
		{:else if !ready}
			<p class="note">{m['dashboard.loading']()}</p>
		{:else}
			<div class="layout">
				<div class="main">
					<section>
						<div class="sec-head">
							<h2>{m['dashboard.restock.gone']()}</h2>
							<span class="count bad">{gone.length}</span>
							<span class="hint">{m['dashboard.restock.goneHint']()}</span>
						</div>
						<ul class="cards">
							{#each gone as s (s.filament.id)}
								{@render card(
									s,
									m['dashboard.restock.goneMeta']({ count: s.usedUp, date: dateLabel(s.lastUsed) })
								)}
							{:else}
								<li class="note">{m['dashboard.restock.none']()}</li>
							{/each}
						</ul>
					</section>

					<section>
						<div class="sec-head">
							<h2>{m['dashboard.restock.running']()}</h2>
							<span class="count warn">{running.length}</span>
							<label class="hint"
								>{m['dashboard.restock.runningHintBefore']()}
								<input class="num-in" type="number" min="50" step="50" bind:value={low} /> g · {m[
									'dashboard.restock.runningHintAfter'
								]()}</label
							>
						</div>
						<ul class="cards">
							{#each running as s (s.filament.id)}
								{@render card(s, m['dashboard.restock.lastUsed']({ date: dateLabel(s.lastUsed) }))}
							{:else}
								<li class="note">{m['dashboard.restock.none']()}</li>
							{/each}
						</ul>
					</section>

					<Catalog
						{stock}
						brands={vendors}
						materials={knownMaterials}
						{inList}
						hiddenIds={hiddenCatalogIds}
						onAdd={addCatalog}
						onHide={hideCatalog}
					/>

					{#if empties.length}
						<section>
							<div class="sec-head">
								<h2>{m['dashboard.restock.empties']()}</h2>
								<span class="count">{empties.length}</span>
								<span class="hint">{m['dashboard.restock.emptiesHint']()}</span>
							</div>
							<ul class="cards">
								{#each empties as r (r.spool.id)}
									<li class="card">
										<a
											class="reel-col"
											href={libraryHref('spool', String(r.spool.id))}
											aria-label={r.filament.name}
										>
											<Reel colors={r.filament.colors} name={r.filament.name} fraction={1} size={84} />
											<span class="left">{gramsLeft(0)}</span>
										</a>
										<div class="body">
											<span class="who">{r.vendor}<span class="dim">&nbsp;· {r.filament.material}</span></span
											>
											<span class="what">{r.filament.name} <span class="dim">#{r.spool.id}</span></span>
											<span class="meta"
												>{m['dashboard.restock.inLocation']({ location: r.spool.location || '—' })}</span
											>
											<div class="actions">
												<button class="btn primary" onclick={() => archive(r.spool)}
													>{m['dashboard.restock.archive']()}</button
												>
												<a class="btn" href={libraryHref('spool', String(r.spool.id))}
													>{m['dashboard.restock.open']()}</a
												>
											</div>
										</div>
									</li>
								{/each}
							</ul>
						</section>
					{/if}

					{#if hiddenCount}
						<section>
							<div class="sec-head">
								<h2>{m['dashboard.restock.hidden']()}</h2>
								<span class="count">{hiddenCount}</span>
								<button
									class="btn small"
									aria-expanded={showHidden}
									aria-controls="hidden-list"
									onclick={() => (showHidden = !showHidden)}
									>{showHidden ? m['dashboard.restock.hide']() : m['dashboard.restock.show']()}</button
								>
							</div>
							{#if showHidden}
								<ul class="cards" id="hidden-list">
									{#each hiddenStock as s (s.filament.id)}
										<li class="card faded">
											<span class="reel-col">
												<Reel colors={s.filament.colors} name={s.filament.name} fraction={1} size={84} />
												<span class="left">{gramsLeft(s.stock)}</span>
											</span>
											<div class="body">
												<span class="who"
													>{s.vendor}<span class="dim">&nbsp;· {s.filament.material}</span></span
												>
												<span class="what">{s.filament.name}</span>
												<div class="actions">
													<button class="btn" onclick={() => unhide(s)}
														>{m['dashboard.restock.showAgain']()}</button
													>
												</div>
											</div>
										</li>
									{/each}
									{#each hiddenCatalog as h (h.id)}
										<li class="card faded">
											<span class="reel-col">
												<Reel colors={h.colors} name={h.name} fraction={1} size={84} />
												<span class="left">{m['dashboard.restock.neverHad']()}</span>
											</span>
											<div class="body">
												<span class="who">{h.brand}<span class="dim">&nbsp;· {h.material}</span></span>
												<span class="what">{h.name}</span>
												<div class="actions">
													<button class="btn" onclick={() => unhideCatalog(h.id)}
														>{m['dashboard.restock.showAgain']()}</button
													>
												</div>
											</div>
										</li>
									{/each}
								</ul>
							{/if}
						</section>
					{/if}
				</div>

				<aside class="list" aria-labelledby="list-title">
					<div class="list-head">
						<h2 id="list-title">{m['dashboard.restock.listTitle']()}</h2>
						<button class="btn" onclick={() => (adding = !adding)}
							>{adding ? m['dashboard.restock.cancel']() : m['dashboard.restock.newColor']()}</button
						>
					</div>

					{#if adding}
						<form class="new" onsubmit={addCustom}>
							<span class="new-title">{m['dashboard.restock.newColorTitle']()}</span>
							<div class="row">
								<label class="lbl narrow"
									>{m['dashboard.restock.color']()}<input
										type="color"
										bind:value={form.color}
										class="color-in"
									/></label
								>
								<label class="lbl"
									>{m['dashboard.restock.name']()}<input
										class="in"
										type="text"
										placeholder={m['dashboard.restock.namePlaceholder']()}
										bind:value={form.name}
									/></label
								>
							</div>
							<div class="row">
								<label class="lbl"
									>{m['dashboard.restock.material']()}<select class="in" bind:value={form.material}>
										{#each knownMaterials as mat (mat)}<option>{mat}</option>{/each}
									</select></label
								>
								<label class="lbl"
									>{m['dashboard.restock.finish']()}<select class="in" bind:value={form.finish}>
										<option>Basic</option><option>Matte</option><option>Silk</option><option
											>Translucent</option
										>
									</select></label
								>
							</div>
							<button class="btn primary" type="submit">{m['dashboard.restock.add']()}</button>
						</form>
					{/if}

					{#each byMaterial as g (g.material)}
						<div class="mat">
							<div class="mat-head">
								<span>{g.material}</span><span>{settings.formatPrice(g.subtotal)}</span>
							</div>
							{#each g.lines as l (l.item.key)}
								<div class="line">
									<div class="line-top">
										<Reel colors={l.colors} name={l.filamentName} fraction={1} size={40} />
										<span class="line-name">{l.name}</span>
										<span class="line-total"
											>{l.quote ? settings.formatPrice(l.quote.price * l.item.qty) : '–'}</span
										>
									</div>
									<div class="line-bottom">
										<select
											class="in small"
											aria-label={m['dashboard.restock.brand']()}
											value={l.item.vendor}
											onchange={(e) => setVendor(l.item, (e.target as HTMLSelectElement).value)}
										>
											<option value="">{m['dashboard.restock.anyBrand']()}</option>
											{#each vendors as v (v)}
												<option value={v}>{m['dashboard.restock.prefer']({ brand: v })}</option>
											{/each}
										</select>
										<span
											class="unit"
											class:est={l.quote?.estimate}
											title={l.quote?.estimate
												? m['dashboard.restock.estTip']()
												: m['dashboard.restock.lastTip']()}
										>
											{#if l.quote}
												{l.quote.estimate
													? m['dashboard.restock.estEach']({ price: settings.formatPrice(l.quote.price) })
													: m['dashboard.restock.lastEach']({ price: settings.formatPrice(l.quote.price) })}
											{:else}
												{m['dashboard.restock.noPrice']()}
											{/if}
										</span>
										<button
											class="qb"
											aria-label={m['dashboard.restock.less']()}
											onclick={() => setQty(l.item, l.item.qty - 1)}>−</button
										>
										<span class="qty">{l.item.qty}</span>
										<button
											class="qb"
											aria-label={m['dashboard.restock.more']()}
											onclick={() => setQty(l.item, l.item.qty + 1)}>+</button
										>
									</div>
								</div>
							{/each}
						</div>
					{:else}
						<p class="empty-list">{m['dashboard.restock.emptyList']()}</p>
					{/each}

					<div class="total">
						<span>{m['dashboard.restock.totalSpools']({ count })}</span>
						<span class="total-money">{settings.formatPrice(total)}</span>
					</div>
					<div class="row">
						<button class="btn primary grow" disabled={!count} onclick={copyText}
							>{m['dashboard.restock.copy']()}</button
						>
						<button class="btn grow" disabled={!count} onclick={exportCsv}
							>{m['dashboard.restock.csv']()}</button
						>
					</div>
					<p class="fine">{m['dashboard.restock.priceNote']()}</p>
				</aside>
			</div>
		{/if}
	</div>
</div>

<style>
	.page {
		flex: 1;
		min-height: 0;
	}
	.wrap {
		max-width: 1600px;
		margin: 0 auto;
		padding: 20px 22px 48px;
		display: flex;
		flex-direction: column;
		gap: 20px;
		align-items: flex-start;
	}
	.note {
		color: var(--text-dim);
		font-size: 13px;
		margin: 0;
	}
	.note.error {
		color: var(--danger-soft);
	}
	.layout {
		width: 100%;
		display: flex;
		flex-wrap: wrap;
		gap: 20px;
		align-items: flex-start;
	}
	.main {
		flex: 999 1 640px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 24px;
	}
	.sec-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 10px;
		margin-bottom: 10px;
	}
	h2 {
		margin: 0;
		font-size: 18px;
		font-weight: 700;
	}
	.count {
		font-size: 12px;
		font-weight: 700;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--surface-raised);
		color: var(--text-2);
	}
	.count.bad {
		background: var(--danger-wash);
		color: var(--danger-soft);
	}
	.count.warn {
		background: rgba(230, 160, 64, 0.16);
		color: #e6a040;
	}
	.hint {
		font-size: 13px;
		color: var(--text-dim);
	}
	.num-in {
		width: 64px;
		font: inherit;
		color: var(--text);
		background: var(--input-bg);
		border: 1px solid var(--border-input);
		border-radius: 6px;
		padding: 2px 6px;
	}
	.cards {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
		gap: 10px;
	}
	/* Grid items stretch to the row's tallest card; the actions sit at the bottom of each. */
	.card {
		display: flex;
		gap: 14px;
		padding: 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background: var(--surface);
	}
	.card.faded {
		opacity: 0.6;
	}
	.reel-col {
		flex: none;
		width: 84px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		color: inherit;
		text-decoration: none;
	}
	.left {
		font-size: 12px;
		font-weight: 600;
		color: var(--text-dim);
		white-space: nowrap;
	}
	.body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.who {
		font-weight: 700;
	}
	.dim {
		color: var(--text-dim);
		font-weight: 500;
	}
	.what {
		font-size: 13px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.meta {
		font-size: 12px;
		color: var(--text-dim);
	}
	.similar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-size: 12px;
		color: var(--success, #7fd08a);
	}
	.sim {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 6px;
		border-radius: 6px;
		background: var(--surface-raised);
		color: var(--text-2);
	}
	.dot {
		display: inline-block;
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		box-shadow: 0 0 0 1px var(--swatch-border);
	}
	.actions {
		margin-top: auto;
		padding-top: 10px;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 34px;
		padding: 0 12px;
		border-radius: var(--radius);
		border: 1px solid var(--border-input);
		background: var(--surface-2);
		color: var(--text);
		font: 600 12.5px var(--font-sans);
		cursor: pointer;
		text-decoration: none;
	}
	.btn:hover {
		border-color: var(--accent);
	}
	.btn.small {
		height: 28px;
		padding: 0 10px;
		align-self: center;
	}
	.btn.primary {
		background: var(--accent-fill);
		border-color: var(--accent-fill);
		color: #fff;
	}
	.btn:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.grow {
		flex: 1;
	}

	/* --- the list --- */
	.list {
		flex: 1 1 380px;
		max-width: 100%;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius-xl, 16px);
		background: var(--surface);
	}
	.list-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.new {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-md);
		background: var(--surface-2);
	}
	.new-title {
		font-weight: 700;
	}
	.row {
		display: flex;
		gap: 10px;
	}
	.lbl {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-dim);
	}
	.lbl.narrow {
		flex: none;
	}
	.in {
		height: 34px;
		font: 500 13px var(--font-sans);
		color: var(--text);
		background: var(--input-bg);
		border: 1px solid var(--border-input);
		border-radius: var(--radius);
		padding: 0 8px;
	}
	.in.small {
		height: 30px;
		font-size: 12px;
	}
	.color-in {
		width: 52px;
		height: 34px;
		padding: 2px;
		border: 1px solid var(--border-input);
		border-radius: var(--radius);
		background: var(--input-bg);
	}
	.mat {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.mat-head {
		display: flex;
		justify-content: space-between;
		padding-bottom: 6px;
		border-bottom: 1px solid var(--border);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.5px;
		text-transform: uppercase;
		color: var(--text-dim);
	}
	.line {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.line-top {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.line-name {
		flex: 1;
		min-width: 0;
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.line-total {
		font-size: 15px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.line-bottom {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding-left: 50px;
	}
	.unit {
		flex: 1;
		font-size: 12px;
		color: var(--text-dim);
		white-space: nowrap;
	}
	.unit.est {
		color: #e6a040;
	}
	.qb {
		width: 30px;
		height: 30px;
		border-radius: var(--radius);
		border: 1px solid var(--border-input);
		background: var(--surface-2);
		color: var(--text);
		font: 600 15px var(--font-sans);
		cursor: pointer;
	}
	.qty {
		width: 20px;
		text-align: center;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.empty-list {
		margin: 0;
		padding: 16px;
		border: 1.5px dashed var(--border-strong);
		border-radius: var(--radius-md);
		text-align: center;
		font-size: 13px;
		color: var(--text-dim);
	}
	.total {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		padding-top: 12px;
		border-top: 1px solid var(--border);
		color: var(--text-dim);
	}
	.total-money {
		font-size: 24px;
		font-weight: 700;
		color: var(--text);
	}
	.fine {
		margin: 0;
		font-size: 12px;
		line-height: 1.5;
		color: var(--text-dim);
	}
</style>
