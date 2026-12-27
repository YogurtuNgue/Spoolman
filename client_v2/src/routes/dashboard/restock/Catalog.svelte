<script lang="ts">
	import Reel from '$components/Reel.svelte';
	import { spoolSource } from '$lib/api/spoolSource';
	import type { ExternalFilament } from '$lib/api/external';
	import * as m from '$lib/paraglide/messages';
	import { BASIC_LINE, catalogColors, lineOf, ownedMatcher } from '$lib/dashboard/catalog';
	import { hueKey } from '$lib/dashboard/reel';
	import type { FilamentStock } from '$lib/dashboard/stats';

	// "Colors You've Never Had": a brand's SpoolmanDB colors in the chosen materials, minus
	// every filament you have had a spool of. Those you had show under "Used Up, Not
	// Replaced" instead. The brand, materials and lines picked are remembered per browser.

	interface Props {
		stock: FilamentStock[];
		brands: string[];
		materials: string[];
		inList: Set<string>;
		hiddenIds: Set<string>;
		onAdd: (ext: ExternalFilament, line: string) => void;
		onHide: (ext: ExternalFilament) => void;
	}
	let { stock, brands, materials, inList, hiddenIds, onAdd, onHide }: Props = $props();

	const PREFS_KEY = 'spoolman-v2-restock-catalog';
	type Prefs = { brand: string; materials: string[]; lines: string[] | null };
	function loadPrefs(): Prefs {
		try {
			const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
			return {
				brand: typeof p.brand === 'string' ? p.brand : 'Bambu Lab',
				materials: Array.isArray(p.materials) ? p.materials : ['PLA', 'PETG'],
				lines: Array.isArray(p.lines) ? p.lines : null
			};
		} catch {
			return { brand: 'Bambu Lab', materials: ['PLA', 'PETG'], lines: null };
		}
	}
	let prefs = $state<Prefs>(loadPrefs());
	$effect(() => {
		try {
			localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
		} catch {
			// Private mode or full storage: the choice just isn't remembered.
		}
	});

	let brandOptions = $derived(brands.includes(prefs.brand) ? brands : [prefs.brand, ...brands]);
	let materialOptions = $derived([...new Set(['PLA', 'PETG', ...materials, ...prefs.materials])]);

	// --- loading ------------------------------------------------------------------------
	let entries = $state<ExternalFilament[]>([]);
	let loading = $state(false);
	let error = $state('');

	async function fetchAll(brand: string, material: string, signal: AbortSignal) {
		const out: ExternalFilament[] = [];
		for (let offset = 0; ; offset += 100) {
			const page = await spoolSource.searchExternalFilaments(`${brand} ${material}`, 100, offset, signal);
			out.push(...page.items);
			if (!page.items.length || offset + page.items.length >= page.total) break;
		}
		return out.filter((e) => e.manufacturer === brand && e.material === material);
	}

	$effect(() => {
		const brand = prefs.brand;
		const mats = [...prefs.materials];
		const abort = new AbortController();
		loading = true;
		error = '';
		Promise.all(mats.map((mat) => fetchAll(brand, mat, abort.signal)))
			.then((lists) => {
				entries = lists.flat();
			})
			.catch((e) => {
				if (!abort.signal.aborted) error = e instanceof Error ? e.message : String(e);
			})
			.finally(() => {
				if (!abort.signal.aborted) loading = false;
			});
		return () => abort.abort();
	});

	// --- what to show -------------------------------------------------------------------
	let owned = $derived(ownedMatcher(stock));
	type Entry = { ext: ExternalFilament; line: string; group: string; colors: string[] };
	let annotated = $derived(
		entries.map((ext) => {
			const line = lineOf(ext);
			return {
				ext,
				line,
				group: `${ext.material} ${line}`,
				colors: catalogColors(ext),
				owned: owned(ext)
			};
		})
	);
	/** Lines present, with how many colors in each you have never had. */
	let lineCounts = $derived.by(() => {
		const counts: Record<string, number> = {};
		for (const a of annotated)
			counts[a.line] = (counts[a.line] ?? 0) + (a.owned || hiddenIds.has(a.ext.id) ? 0 : 1);
		return counts;
	});
	let lineOptions = $derived(
		Object.keys(lineCounts).sort((a, b) =>
			a === BASIC_LINE ? -1 : b === BASIC_LINE ? 1 : a.localeCompare(b)
		)
	);
	/** Lines shown: the saved pick, or by default the lines you have had something from. */
	let activeLines = $derived.by(() => {
		if (prefs.lines) return new Set(prefs.lines);
		const had = new Set(annotated.filter((a) => a.owned).map((a) => a.line));
		return had.size ? had : new Set(lineOptions);
	});
	let groups = $derived.by(() => {
		const shown = annotated.filter((a) => !a.owned && !hiddenIds.has(a.ext.id) && activeLines.has(a.line));
		const byGroup: Record<string, Entry[]> = {};
		for (const a of shown) (byGroup[a.group] ??= []).push(a);
		return Object.entries(byGroup)
			.sort(([a], [b]) => {
				const [ma, ...la] = a.split(' ');
				const [mb, ...lb] = b.split(' ');
				const l1 = la.join(' ');
				const l2 = lb.join(' ');
				return (
					materials.indexOf(ma) - materials.indexOf(mb) ||
					ma.localeCompare(mb) ||
					(l1 === BASIC_LINE ? -1 : l2 === BASIC_LINE ? 1 : l1.localeCompare(l2))
				);
			})
			.map(([group, list]) => ({
				group,
				list: list.sort((a, b) => hueKey(a.colors[0]) - hueKey(b.colors[0]))
			}));
	});
	let shownCount = $derived(groups.reduce((n, g) => n + g.list.length, 0));

	function toggleMaterial(mat: string) {
		const has = prefs.materials.includes(mat);
		if (has && prefs.materials.length === 1) return;
		prefs.materials = has ? prefs.materials.filter((x) => x !== mat) : [...prefs.materials, mat];
	}
	function toggleLine(line: string) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local, not reactive state
		const now = new Set(activeLines);
		if (now.has(line)) now.delete(line);
		else now.add(line);
		prefs.lines = [...now];
	}
	function allLines() {
		prefs.lines = activeLines.size === lineOptions.length ? [] : [...lineOptions];
	}
</script>

<section>
	<div class="sec-head">
		<h2>{m['dashboard.restock.catalog']()}</h2>
		<span class="count">{shownCount}</span>
		<span class="hint">{m['dashboard.restock.catalogHint']()}</span>
	</div>

	<div class="filters">
		<label class="brand"
			>{m['dashboard.restock.brand']()}
			<select bind:value={prefs.brand}>
				{#each brandOptions as b (b)}
					<option value={b}>{b}</option>
				{/each}
			</select>
		</label>
		<div class="chips" role="group" aria-label={m['dashboard.restock.material']()}>
			{#each materialOptions as mat (mat)}
				<button
					type="button"
					class="chip"
					aria-pressed={prefs.materials.includes(mat)}
					onclick={() => toggleMaterial(mat)}>{mat}</button
				>
			{/each}
		</div>
		{#if lineOptions.length > 1}
			<div class="chips" role="group" aria-label={m['dashboard.restock.catalogLines']()}>
				<button
					type="button"
					class="chip"
					aria-pressed={activeLines.size === lineOptions.length}
					onclick={allLines}>{m['dashboard.restock.catalogAllLines']()}</button
				>
				{#each lineOptions as line (line)}
					<button
						type="button"
						class="chip"
						aria-pressed={activeLines.has(line)}
						onclick={() => toggleLine(line)}>{line} <span class="n">{lineCounts[line]}</span></button
					>
				{/each}
			</div>
		{/if}
	</div>

	{#if error}
		<p class="note error">{m['dashboard.restock.catalogError']({ error })}</p>
	{:else if loading && !entries.length}
		<p class="note">{m['dashboard.restock.catalogLoading']()}</p>
	{:else if !groups.length}
		<p class="note">{m['dashboard.restock.catalogNone']()}</p>
	{:else}
		{#each groups as g (g.group)}
			<h3>{g.group}</h3>
			<ul class="grid">
				{#each g.list as e (e.ext.id)}
					{@const key = `x:${e.ext.id}`}
					<li class="tile">
						<Reel colors={e.colors} name={e.ext.name} fraction={1} size={64} />
						<span class="name" title={e.ext.name}>{e.ext.name}</span>
						<div class="acts">
							<button class="btn" class:primary={!inList.has(key)} onclick={() => onAdd(e.ext, e.line)}>
								{inList.has(key) ? m['dashboard.restock.onList']() : m['dashboard.restock.add']()}
							</button>
							<button
								class="btn ghost"
								title={m['dashboard.restock.notAgain']()}
								aria-label={`${m['dashboard.restock.notAgain']()}: ${e.ext.name}`}
								onclick={() => onHide(e.ext)}>✕</button
							>
						</div>
					</li>
				{/each}
			</ul>
		{/each}
	{/if}
</section>

<style>
	section {
		margin-bottom: 28px;
	}
	.sec-head {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 8px 10px;
		margin-bottom: 10px;
	}
	h2 {
		margin: 0;
		font-size: 18px;
	}
	h3 {
		margin: 14px 0 8px;
		font-size: 13px;
		font-weight: 700;
		color: var(--text-2);
	}
	.count {
		font-size: 12px;
		font-weight: 700;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--surface-2);
	}
	.hint,
	.note {
		font-size: 13px;
		color: var(--text-dim);
	}
	.note.error {
		color: var(--danger, #d9534f);
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 14px;
		margin-bottom: 6px;
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		color: var(--text-2);
	}
	select {
		font: inherit;
		padding: 4px 8px;
		border-radius: 8px;
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		font: inherit;
		font-size: 12px;
		font-weight: 600;
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text-2);
		cursor: pointer;
	}
	.chip[aria-pressed='true'] {
		background: var(--accent-fill);
		border-color: var(--accent-fill);
		color: #fff;
	}
	.chip .n {
		opacity: 0.7;
		font-weight: 500;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
		gap: 8px;
	}
	.tile {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 10px 8px 8px;
		border: 1px solid var(--border);
		border-radius: 12px;
		background: var(--surface);
		min-width: 0;
	}
	.name {
		font-size: 12px;
		font-weight: 600;
		text-align: center;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.acts {
		display: flex;
		gap: 4px;
		margin-top: auto;
		width: 100%;
	}
	.btn {
		flex: 1;
		font: inherit;
		font-size: 12px;
		font-weight: 600;
		height: 30px;
		padding: 0 6px;
		border-radius: var(--radius);
		border: 1px solid var(--border-input);
		background: var(--surface-2);
		color: var(--text);
		cursor: pointer;
		white-space: nowrap;
	}
	.btn.primary {
		background: var(--accent-fill);
		border-color: var(--accent-fill);
		color: #fff;
	}
	.btn.ghost {
		flex: none;
		width: 30px;
		color: var(--text-dim);
	}
</style>
