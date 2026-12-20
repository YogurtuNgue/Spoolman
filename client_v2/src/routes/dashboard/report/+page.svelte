<script lang="ts">
	/* eslint-disable svelte/no-navigation-without-resolve -- hrefs come from resolve() / libraryHref() */
	import DashboardTabs from '$components/DashboardTabs.svelte';
	import { settings } from '$lib/stores/settings.svelte';
	import { resolve } from '$app/paths';
	import { libraryHref } from '$lib/library/params';
	import * as m from '$lib/paraglide/messages';
	import { collection } from '$lib/dashboard/collection.svelte';
	import { basePaint } from '$lib/dashboard/reel';
	import {
		COLOR_FAMILIES,
		FAMILY_SWATCH,
		colorFamily,
		consumedOf,
		isUsedUp,
		priceOf,
		spentOf,
		type ColorFamily,
		type Row
	} from '$lib/dashboard/stats';
	import Info from '@lucide/svelte/icons/info';

	// The Report tab: how much filament went where, and what it cost, sliced by brand,
	// material, color and period. Money is price × share used; a spool's price is its own,
	// else its filament's.

	$effect(() => {
		collection.ensure();
	});

	type Status = 'all' | 'active' | 'archived';
	type Period = 'all' | 'year' | '90d';

	let brands = $state<string[]>([]);
	let mats = $state<string[]>([]);
	let fams = $state<ColorFamily[]>([]);
	let status = $state<Status>('all');
	let period = $state<Period>('all');

	function toggle<T>(list: T[], v: T): T[] {
		return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
	}
	function clearAll() {
		brands = [];
		mats = [];
		fams = [];
		status = 'all';
		period = 'all';
	}

	let rows = $derived(collection.rows);
	let allBrands = $derived([...new Set(rows.map((r) => r.vendor || '—'))].sort((a, b) => a.localeCompare(b)));
	let allMats = $derived(
		[...new Set(rows.map((r) => r.filament.material))].sort((a, b) => a.localeCompare(b))
	);
	let allFams = $derived(
		COLOR_FAMILIES.filter((f) => rows.some((r) => colorFamily(r.filament.colors) === f))
	);

	function inPeriod(r: Row): boolean {
		if (period === 'all') return true;
		const t = r.spool.lastUsed ? Date.parse(r.spool.lastUsed) : NaN;
		if (Number.isNaN(t)) return false;
		const now = new Date();
		if (period === 'year') return new Date(t).getFullYear() === now.getFullYear();
		return now.getTime() - t <= 90 * 24 * 3600 * 1000;
	}

	let picked = $derived(
		rows.filter(
			(r) =>
				(!brands.length || brands.includes(r.vendor || '—')) &&
				(!mats.length || mats.includes(r.filament.material)) &&
				(!fams.length || fams.includes(colorFamily(r.filament.colors))) &&
				(status === 'all' || (status === 'archived') === r.spool.archived) &&
				inPeriod(r)
		)
	);

	const sum = (xs: Row[], f: (r: Row) => number) => xs.reduce((a, r) => a + f(r), 0);
	let consumed = $derived(sum(picked, (r) => consumedOf(r.spool)));
	let spent = $derived(sum(picked, spentOf));
	let bought = $derived(sum(picked, (r) => priceOf(r) ?? 0));
	let usedUp = $derived(picked.filter((r) => isUsedUp(r.spool)).length);
	let priced = $derived(rows.filter((r) => priceOf(r) !== undefined).length);

	const kgText = (g: number) => `${(g / 1000).toFixed(g < 10000 ? 2 : 1)} kg`;
	const money = (v: number) => settings.formatPrice(v);

	type Bar = { label: string; grams: number; money: number; priced: number; swatch: string };
	function groupBy(key: (r: Row) => string, swatch: (k: string) => string): Bar[] {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local, not reactive state
		const by = new Map<string, Bar>();
		for (const r of picked) {
			const k = key(r);
			const b = by.get(k) ?? { label: k, grams: 0, money: 0, priced: 0, swatch: swatch(k) };
			b.grams += consumedOf(r.spool);
			b.money += spentOf(r);
			if (priceOf(r) !== undefined) b.priced++;
			by.set(k, b);
		}
		return [...by.values()].sort((a, b) => b.grams - a.grams);
	}
	let charts = $derived([
		{
			title: m['dashboard.report.byBrand'](),
			bars: groupBy(
				(r) => r.vendor || '—',
				() => 'var(--accent)'
			)
		},
		{
			title: m['dashboard.report.byMaterial'](),
			bars: groupBy(
				(r) => r.filament.material,
				() => 'var(--accent)'
			)
		},
		{
			title: m['dashboard.report.byColor'](),
			bars: groupBy(
				(r) => colorFamily(r.filament.colors),
				(k) => FAMILY_SWATCH[k as ColorFamily]
			)
		}
	]);

	// --- the breakdown table ------------------------------------------------------
	type Col = 'name' | 'material' | 'usedUp' | 'consumed' | 'spent' | 'onHand';
	type Line = {
		id: string;
		name: string;
		material: string;
		colors: string[];
		spools: number;
		usedUp: number;
		consumed: number;
		spent: number;
		priced: number;
		onHand: number;
	};
	let sortCol = $state<Col>('consumed');
	let sortAsc = $state(false);

	let lines = $derived.by<Line[]>(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local, not reactive state
		const by = new Map<string, Line>();
		for (const r of picked) {
			const id = r.filament.id;
			const l = by.get(id) ?? {
				id,
				name: `${r.vendor ? r.vendor + ' · ' : ''}${r.filament.name}`,
				material: r.filament.material,
				colors: r.filament.colors,
				spools: 0,
				usedUp: 0,
				consumed: 0,
				spent: 0,
				priced: 0,
				onHand: 0
			};
			l.spools++;
			if (isUsedUp(r.spool)) l.usedUp++;
			l.consumed += consumedOf(r.spool);
			l.spent += spentOf(r);
			if (priceOf(r) !== undefined) l.priced++;
			if (!r.spool.archived) l.onHand += Math.max(0, r.spool.remaining);
			by.set(id, l);
		}
		const dir = sortAsc ? 1 : -1;
		return [...by.values()].sort((a, b) => {
			const x = a[sortCol];
			const y = b[sortCol];
			const c = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number);
			return c * dir || b.consumed - a.consumed;
		});
	});

	function sortBy(col: Col) {
		if (sortCol === col) sortAsc = !sortAsc;
		else {
			sortCol = col;
			sortAsc = col === 'name' || col === 'material';
		}
	}
	const cols: { key: Col; label: () => string; num: boolean; width: string }[] = [
		{ key: 'name', label: m['dashboard.report.colFilament'], num: false, width: '36%' },
		{ key: 'material', label: m['dashboard.report.colMaterial'], num: false, width: '10%' },
		{ key: 'usedUp', label: m['dashboard.report.colUsedUp'], num: true, width: '14%' },
		{ key: 'consumed', label: m['dashboard.report.colConsumed'], num: true, width: '13%' },
		{ key: 'spent', label: m['dashboard.report.colSpent'], num: true, width: '13%' },
		{ key: 'onHand', label: m['dashboard.report.colOnHand'], num: true, width: '14%' }
	];
	const periods: { key: Period; label: () => string }[] = [
		{ key: 'all', label: m['dashboard.report.periodAll'] },
		{ key: 'year', label: m['dashboard.report.periodYear'] },
		{ key: '90d', label: m['dashboard.report.period90'] }
	];
	const statuses: { key: Status; label: () => string }[] = [
		{ key: 'all', label: m['dashboard.report.statusAll'] },
		{ key: 'active', label: m['dashboard.report.statusActive'] },
		{ key: 'archived', label: m['dashboard.report.statusArchived'] }
	];
</script>

<svelte:head>
	<title>{m['dashboard.tabs.report']()} · {m['dashboard.dashboard']()}</title>
</svelte:head>

<div class="page scroll-y">
	<div class="wrap">
		<div class="toolbar">
			<DashboardTabs />
			{#if collection.loaded && priced < rows.length}
				<p class="banner">
					<Info size={15} />
					<span
						>{m['dashboard.report.pricedNote']({ priced, total: rows.length })}
						<a href={resolve('/')}>{m['dashboard.report.backfill']()}</a></span
					>
				</p>
			{/if}
		</div>

		{#if collection.error}
			<p class="note error">{m['dashboard.loadError']({ error: collection.error })}</p>
		{:else if !collection.loaded}
			<p class="note">{m['dashboard.loading']()}</p>
		{:else}
			<div class="layout">
				<aside class="filters" aria-label={m['dashboard.report.filters']()}>
					<div class="filters-head">
						<h2>{m['dashboard.report.filters']()}</h2>
						<button class="chip" onclick={clearAll}>{m['dashboard.report.clear']()}</button>
					</div>
					<fieldset>
						<legend>{m['dashboard.report.brand']()}</legend>
						{#each allBrands as b (b)}
							<button
								class="chip"
								aria-pressed={brands.includes(b)}
								onclick={() => (brands = toggle(brands, b))}>{b}</button
							>
						{/each}
					</fieldset>
					<fieldset>
						<legend>{m['dashboard.report.material']()}</legend>
						{#each allMats as x (x)}
							<button class="chip" aria-pressed={mats.includes(x)} onclick={() => (mats = toggle(mats, x))}
								>{x}</button
							>
						{/each}
					</fieldset>
					<fieldset>
						<legend>{m['dashboard.report.color']()}</legend>
						{#each allFams as f (f)}
							<button
								class="sw"
								style="background:{FAMILY_SWATCH[f]}"
								aria-pressed={fams.includes(f)}
								aria-label={f}
								title={f}
								onclick={() => (fams = toggle(fams, f))}
							></button>
						{/each}
					</fieldset>
					<fieldset>
						<legend>{m['dashboard.report.spools']()}</legend>
						{#each statuses as s (s.key)}
							<button class="chip" aria-pressed={status === s.key} onclick={() => (status = s.key)}
								>{s.label()}</button
							>
						{/each}
					</fieldset>
					<fieldset>
						<legend>{m['dashboard.report.period']()}</legend>
						{#each periods as p (p.key)}
							<button class="chip" aria-pressed={period === p.key} onclick={() => (period = p.key)}
								>{p.label()}</button
							>
						{/each}
					</fieldset>
				</aside>

				<div class="main">
					<section class="kpis" aria-label={m['dashboard.report.keyFigures']()}>
						<div class="kpi">
							<span class="k-label">{m['dashboard.report.kpiConsumed']()}</span>
							<span class="k-value">{kgText(consumed)}</span>
							<span class="k-sub">{m['dashboard.spoolCount']({ count: picked.length })}</span>
						</div>
						<div class="kpi">
							<span class="k-label">{m['dashboard.report.kpiSpent']()}</span>
							<span class="k-value">{money(spent)}</span>
							<span class="k-sub">{m['dashboard.report.kpiSpentSub']()}</span>
						</div>
						<div class="kpi">
							<span class="k-label">{m['dashboard.report.kpiBought']()}</span>
							<span class="k-value">{money(bought)}</span>
							<span class="k-sub">{m['dashboard.report.kpiBoughtSub']()}</span>
						</div>
						<div class="kpi">
							<span class="k-label">{m['dashboard.report.kpiAverage']()}</span>
							<span class="k-value">{consumed > 0 ? `${money((spent / consumed) * 1000)}/kg` : '–'}</span>
							<span class="k-sub">{m['dashboard.report.kpiAverageSub']()}</span>
						</div>
						<div class="kpi">
							<span class="k-label">{m['dashboard.report.kpiUsedUp']()}</span>
							<span class="k-value">{usedUp}</span>
							<span class="k-sub">{m['dashboard.report.kpiUsedUpSub']()}</span>
						</div>
					</section>

					<div class="charts">
						{#each charts as c (c.title)}
							{@const max = Math.max(1, ...c.bars.map((b) => b.grams))}
							<section class="card">
								<div class="card-head">
									<h3>{c.title}</h3>
									<span class="unit">kg · {settings.currencySymbol}</span>
								</div>
								{#each c.bars as b (b.label)}
									<div class="bar-row">
										<span class="bar-label"
											><span class="dot" style="background:{b.swatch}"></span>{b.label}</span
										>
										<span class="track"
											><span class="fill" style="width:{(b.grams / max) * 100}%;background:{b.swatch}"
											></span></span
										>
										<span class="bar-num"
											>{(b.grams / 1000).toFixed(1)} · {b.priced ? money(b.money) : '–'}</span
										>
									</div>
								{:else}
									<p class="note">{m['dashboard.report.nothing']()}</p>
								{/each}
							</section>
						{/each}
					</div>

					<section class="card">
						<h3>{m['dashboard.report.breakdown']()}</h3>
						<div class="table-box">
							<table class="t">
								<thead>
									<tr>
										{#each cols as c (c.key)}
											<th
												scope="col"
												style="width:{c.width}"
												aria-sort={sortCol === c.key ? (sortAsc ? 'ascending' : 'descending') : 'none'}
											>
												<button
													class="sh"
													class:num={c.num}
													class:on={sortCol === c.key}
													onclick={() => sortBy(c.key)}
												>
													{c.label()}<span class="arrow" aria-hidden="true"
														>{sortCol === c.key ? (sortAsc ? '↑' : '↓') : '↕'}</span
													>
												</button>
											</th>
										{/each}
									</tr>
								</thead>
								<tbody>
									{#each lines as l (l.id)}
										<tr>
											<th scope="row">
												<span class="fil"
													><span class="swatch" style="background:{basePaint(l.colors)}"></span><a
														href={libraryHref('filament', l.id)}>{l.name}</a
													></span
												>
											</th>
											<td>{l.material}</td>
											<td class="num">{m['dashboard.report.ofSpools']({ n: l.usedUp, total: l.spools })}</td>
											<td class="num">{kgText(l.consumed)}</td>
											<td class="num">{l.priced ? money(l.spent) : '–'}</td>
											<td class="num">{kgText(l.onHand)}</td>
										</tr>
									{:else}
										<tr><td colspan="6" class="note">{m['dashboard.report.nothing']()}</td></tr>
									{/each}
								</tbody>
							</table>
						</div>
					</section>

					<section class="card dashed">
						<h3>{m['dashboard.report.overTime']()}</h3>
						<p class="note">{m['dashboard.report.overTimeNote']()}</p>
					</section>
				</div>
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
	}
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.banner {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		padding: 8px 12px;
		border-radius: var(--radius-md);
		border: 1px solid var(--accent-border);
		background: var(--accent-wash);
		color: var(--accent-soft);
		font-size: 13px;
	}
	.banner a {
		color: var(--accent-link);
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
		display: flex;
		flex-wrap: wrap;
		gap: 20px;
		align-items: flex-start;
	}
	.filters {
		flex: 1 1 250px;
		max-width: 100%;
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius-xl, 16px);
		background: var(--surface);
	}
	.filters-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	h2,
	h3 {
		margin: 0;
		font-size: 15px;
		font-weight: 700;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	legend {
		padding: 0 0 8px;
		font-size: 11.5px;
		font-weight: 700;
		letter-spacing: 0.5px;
		text-transform: uppercase;
		color: var(--text-dim);
	}
	.chip {
		font: 500 12.5px var(--font-sans);
		height: 30px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--border-input);
		background: var(--surface-2);
		color: var(--text-2);
		cursor: pointer;
	}
	.chip:hover {
		border-color: var(--accent);
	}
	.chip[aria-pressed='true'] {
		background: var(--accent-fill);
		border-color: var(--accent-fill);
		color: #fff;
	}
	.sw {
		width: 34px;
		height: 34px;
		border-radius: 8px;
		border: 2px solid transparent;
		box-shadow: 0 0 0 1px var(--swatch-border);
		cursor: pointer;
		padding: 0;
	}
	.sw[aria-pressed='true'] {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 2px var(--surface);
	}
	.main {
		flex: 999 1 640px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.kpis {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 12px;
	}
	.kpi,
	.card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		padding: 14px 16px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.card {
		gap: 12px;
		border-radius: var(--radius-xl, 16px);
	}
	.card.dashed {
		border-style: dashed;
		background: none;
	}
	.k-label,
	.k-sub {
		font-size: 12px;
		color: var(--text-dim);
	}
	.k-value {
		font-size: 26px;
		font-weight: 700;
	}
	.charts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
		gap: 16px;
	}
	.card-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
	}
	.unit {
		font-size: 12px;
		color: var(--text-dim);
	}
	.bar-row {
		display: grid;
		grid-template-columns: 96px minmax(0, 1fr) 110px;
		gap: 10px;
		align-items: center;
		font-size: 12.5px;
	}
	.bar-label {
		display: flex;
		align-items: center;
		gap: 6px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.dot {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 3px;
		box-shadow: 0 0 0 1px var(--swatch-border);
	}
	.track {
		height: 14px;
		border-radius: 4px;
		background: var(--track);
		overflow: hidden;
	}
	.fill {
		display: block;
		height: 100%;
		border-radius: 4px;
	}
	.bar-num {
		text-align: right;
		font-variant-numeric: tabular-nums;
		color: var(--text-2);
	}
	.table-box {
		overflow: auto;
		max-height: 560px;
	}
	.t {
		width: 100%;
		min-width: 640px;
		border-collapse: separate;
		border-spacing: 0;
		font-size: 13px;
	}
	.t th,
	.t td {
		padding: 9px 10px;
		text-align: left;
		border-bottom: 1px solid var(--border-soft);
		font-weight: 500;
	}
	.t thead th {
		position: sticky;
		top: 0;
		z-index: 1;
		padding: 0;
		background: var(--surface);
		border-bottom: 1px solid var(--border);
	}
	.t .num {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.sh {
		all: unset;
		box-sizing: border-box;
		width: 100%;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 9px 10px;
		font: 600 12.5px var(--font-sans);
		color: var(--text-dim);
		cursor: pointer;
		border-radius: 6px;
	}
	.sh.num {
		justify-content: flex-end;
	}
	.sh:hover,
	.sh.on {
		color: var(--text);
	}
	.sh:hover {
		background: var(--surface-raised);
	}
	.sh:focus-visible {
		outline: 2px solid var(--accent);
	}
	.arrow {
		width: 10px;
		text-align: center;
		opacity: 0.35;
	}
	.sh:hover .arrow {
		opacity: 1;
	}
	.sh.on .arrow {
		opacity: 1;
		color: var(--accent-soft);
	}
	.fil {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.fil a {
		color: inherit;
		text-decoration: none;
	}
	.fil a:hover {
		text-decoration: underline;
	}
	.swatch {
		flex: none;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		box-shadow: 0 0 0 1px var(--swatch-border);
	}
</style>
