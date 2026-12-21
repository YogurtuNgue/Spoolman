<script lang="ts">
	/* eslint-disable svelte/no-navigation-without-resolve --
	   Every href below comes from libraryHref(), which already resolves against the deploy
	   base path; resolving again would double-apply it. */
	import Reel from '$components/Reel.svelte';
	import DashboardTabs from '$components/DashboardTabs.svelte';
	import type { Filament, Spool } from '$lib/types';
	import { inventory } from '$lib/stores/inventory.svelte';
	import { settings } from '$lib/stores/settings.svelte';
	import { spoolSource } from '$lib/api/spoolSource';
	import { libraryHref } from '$lib/library/params';
	import { weightAuto } from '$lib/utils/format';
	import * as m from '$lib/paraglide/messages';
	import { collection } from '$lib/dashboard/collection.svelte';
	import { dashboardPrefs } from '$lib/dashboard/prefs.svelte';
	import { loadLayout, saveGroups, saveSpoolOrders, type DashboardLayout } from '$lib/dashboard/layout';
	import { fillFraction, hueKey } from '$lib/dashboard/reel';
	import { printerSlots } from '$lib/dashboard/printer';
	import type { Row } from '$lib/dashboard/stats';
	import { dndzone, SHADOW_ITEM_MARKER_PROPERTY_NAME, type DndEvent } from 'svelte-dnd-action';
	import { flushSync } from 'svelte';
	import { flip } from 'svelte/animate';
	import Plus from '@lucide/svelte/icons/plus';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Rows3 from '@lucide/svelte/icons/rows-3';

	// The Status board: one row per location ("box"), each spool drawn as a reel in its own
	// color. Dragging a reel to another box changes its location; dragging within a box
	// reorders it. A box can be split into one row per material (the "Unopened" shelf of
	// unopened spools, typically), and the material rows can be reordered.
	//
	// Box order and spool order are the dashboard's existing location layout settings, so
	// this board and the old client agree on them.

	const FLIP = 180;
	const FIELD = 'location';
	const UNASSIGNED = '';

	type SortMode = 'custom' | 'remaining' | 'color' | 'brand';

	/** One reel on the board. Identical unopened spools share one, drawn stacked. */
	type Tile = {
		id: string;
		spools: Spool[];
		filament: Filament;
		vendor: string;
		[SHADOW_ITEM_MARKER_PROPERTY_NAME]?: boolean;
	};
	/** A drop zone: a whole box, or one material row of a split box. */
	type Zone = { id: string; location: string; material?: string; tiles: Tile[] };
	type Box = { id: string; key: string; zones: Zone[]; count: number; grams: number; split: boolean };

	// --- loading ---------------------------------------------------------------
	let layout = $state<DashboardLayout>({ groups: {}, spoolOrders: {} });
	let layoutLoaded = $state(false);

	$effect(() => {
		collection.ensure();
		const abort = new AbortController();
		(async () => {
			try {
				const [l] = await Promise.all([loadLayout(abort.signal), dashboardPrefs.load(abort.signal)]);
				layout = l;
			} catch (e) {
				if (!abort.signal.aborted) console.error('Failed to load dashboard layout', e);
			} finally {
				layoutLoaded = true;
			}
		})();
		return () => abort.abort();
	});

	// A tab left open keeps its own copy of the layout; read it again when the tab comes
	// back, so an old copy never overwrites changes made elsewhere since.
	$effect(() => {
		let abort: AbortController | undefined;
		const refresh = async () => {
			if (document.visibilityState !== 'visible' || !layoutLoaded || dragging || editingKey !== null) return;
			abort?.abort();
			abort = new AbortController();
			try {
				const [l] = await Promise.all([loadLayout(abort.signal), dashboardPrefs.load(abort.signal)]);
				if (!dragging) layout = l;
			} catch (e) {
				if (!abort.signal.aborted) console.error('Failed to reload dashboard layout', e);
			}
		};
		document.addEventListener('visibilitychange', refresh);
		window.addEventListener('focus', refresh);
		return () => {
			abort?.abort();
			document.removeEventListener('visibilitychange', refresh);
			window.removeEventListener('focus', refresh);
		};
	});

	let ready = $derived(collection.loaded && layoutLoaded);
	let boxOrder = $derived(layout.groups[FIELD] ?? []);
	let spoolOrders = $derived(layout.spoolOrders[FIELD] ?? {});

	// --- filters ------------------------------------------------------------------
	let material = $state<string>('');
	let sort = $state<SortMode>('custom');

	let active = $derived(collection.active);
	let materials = $derived(dashboardPrefs.orderMaterials(new Set(active.map((r) => r.filament.material))));
	let shown = $derived(material ? active.filter((r) => r.filament.material === material) : active);

	let totals = $derived({
		grams: shown.reduce((a, r) => a + Math.max(0, r.spool.remaining), 0),
		spools: shown.length,
		sealed: shown.filter((r) => r.spool.unused).length,
		low: shown.filter((r) => r.spool.remaining > 0 && settings.isLow(r.spool.remaining, r.spool.unused))
			.length,
		empty: shown.filter((r) => r.spool.remaining <= 0).length
	});

	// --- printer -------------------------------------------------------------------
	let printer = $derived(printerSlots(active.map((r) => r.spool)));
	// Spools in the printer are drawn there, not in their box. Their location is left as
	// it is, so when SpoolmanSync unloads one it shows up in its box again by itself.
	let loaded = $derived(new Set(printer.slots.flatMap((t) => (t.spool ? [t.spool.id] : []))));
	let multiUnit = $derived(
		new Set(printer.slots.filter((s) => s.kind === 'ams').map((s) => s.unit)).size > 1
	);
	function rowOf(spool: Spool): Row | undefined {
		return active.find((r) => r.spool.id === spool.id);
	}

	// --- building the board -----------------------------------------------------------
	function rank(order: number[] | undefined): (id: number) => number {
		const at = new Map((order ?? []).map((id, i) => [id, i]));
		return (id) => at.get(id) ?? Number.MAX_SAFE_INTEGER;
	}

	function sortTiles(tiles: Tile[], location: string): Tile[] {
		if (sort === 'custom') {
			const r = rank(spoolOrders[location]);
			return tiles.sort((a, b) => r(a.spools[0].id) - r(b.spools[0].id) || a.spools[0].id - b.spools[0].id);
		}
		if (sort === 'remaining') return tiles.sort((a, b) => a.spools[0].remaining - b.spools[0].remaining);
		if (sort === 'color')
			return tiles.sort((a, b) => hueKey(a.filament.colors[0]) - hueKey(b.filament.colors[0]));
		return tiles.sort((a, b) =>
			`${a.vendor} ${a.filament.name}`.localeCompare(`${b.vendor} ${b.filament.name}`)
		);
	}

	/** Reels for some rows: unopened spools of the same filament stack into one. */
	function tilesOf(rows: Row[]): Tile[] {
		const tiles: Tile[] = [];
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local, not reactive state
		const sealed = new Map<string, Tile>();
		const r = rank(spoolOrders[rows[0]?.spool.location ?? '']);
		const ordered = [...rows].sort((a, b) => r(a.spool.id) - r(b.spool.id) || a.spool.id - b.spool.id);
		for (const row of ordered) {
			if (row.spool.unused) {
				const held = sealed.get(row.filament.id);
				if (held) {
					held.spools.push(row.spool);
					continue;
				}
			}
			const tile: Tile = {
				id: `s:${row.spool.id}`,
				spools: [row.spool],
				filament: row.filament,
				vendor: row.vendor
			};
			if (row.spool.unused) sealed.set(row.filament.id, tile);
			tiles.push(tile);
		}
		return tiles;
	}

	function boxKeys(present: Set<string>): string[] {
		const all: string[] = [];
		for (const k of boxOrder) if (!all.includes(k)) all.push(k);
		for (const k of [...present].sort((a, b) => a.localeCompare(b))) if (!all.includes(k)) all.push(k);
		return all.filter((k) => k !== UNASSIGNED || present.has(UNASSIGNED));
	}

	function buildBoxes(): Box[] {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient local, not reactive state
		const byLoc = new Map<string, Row[]>();
		for (const r of active) {
			if (loaded.has(r.spool.id)) continue;
			const list = byLoc.get(r.spool.location) ?? [];
			list.push(r);
			byLoc.set(r.spool.location, list);
		}
		return boxKeys(new Set(byLoc.keys())).map((key) => {
			const all = byLoc.get(key) ?? [];
			const rows = material ? all.filter((r) => r.filament.material === material) : all;
			const split = dashboardPrefs.isSplit(key);
			const zones: Zone[] = split
				? dashboardPrefs.orderMaterials(new Set(rows.map((r) => r.filament.material))).map((mat) => ({
						id: `z:${key}|${mat}`,
						location: key,
						material: mat,
						tiles: sortTiles(tilesOf(rows.filter((r) => r.filament.material === mat)), key)
					}))
				: [{ id: `z:${key}`, location: key, tiles: sortTiles(tilesOf(rows), key) }];
			if (split && zones.length === 0) zones.push({ id: `z:${key}`, location: key, tiles: [] });
			return {
				id: `b:${key}`,
				key,
				zones,
				split,
				count: all.length,
				grams: all.reduce((a, r) => a + Math.max(0, r.spool.remaining), 0)
			};
		});
	}

	let boxes = $state<Box[]>([]);
	let dragging = $state(false);
	let boxesDragDisabled = $state(true);

	$effect(() => {
		if (!ready || dragging) return;
		const next = buildBoxes();
		boxes = next;
		// Keep the saved box order in step with what is shown, so boxes found from spools
		// are remembered in place. Only when it differs, so this settles.
		const keys = next.map((b) => b.key);
		if (JSON.stringify(keys) !== JSON.stringify(boxOrder)) saveBoxOrder(keys);
	});

	function saveBoxOrder(keys: string[]) {
		layout.groups = { ...layout.groups, [FIELD]: keys };
		saveGroups(layout.groups);
	}

	// --- dragging spools ------------------------------------------------------------------
	function liftDragged(el: HTMLElement | undefined) {
		el?.classList.add('lifted');
	}

	function zoneConsider(bi: number, zi: number, e: CustomEvent<DndEvent<Tile>>) {
		dragging = true;
		boxes[bi].zones[zi].tiles = e.detail.items;
	}

	function zoneFinalize(bi: number, zi: number, e: CustomEvent<DndEvent<Tile>>) {
		boxes[bi].zones[zi].tiles = e.detail.items;
		dragging = false;
		commitSpools();
	}

	/**
	 * Save the outcome of a drag: move what landed in another box, then store every box's
	 * order. A stacked reel moves ONE of its spools; the rest stay where they were. Diff-based,
	 * so the second finalize of a cross-box move finds nothing left to do.
	 */
	function commitSpools() {
		const next: Record<string, number[]> = { ...spoolOrders };
		let moved = false;
		for (const box of boxes) {
			const ids: number[] = [];
			for (const zone of box.zones) {
				for (const tile of zone.tiles) {
					const [first, ...rest] = tile.spools;
					if (first.location !== box.key) {
						moved = true;
						inventory.patchSpool(first.id, { location: box.key });
						spoolSource
							.saveSpool(first.id, { location: box.key })
							.catch((err) => console.error('Move failed', err));
						ids.push(first.id);
					} else {
						ids.push(first.id, ...rest.map((s) => s.id));
					}
				}
			}
			// Spools hidden by the material filter keep their places after the shown ones.
			const kept = (spoolOrders[box.key] ?? []).filter((id) => !ids.includes(id));
			next[box.key] = [...ids, ...kept];
		}
		if (moved || sort === 'custom' || JSON.stringify(next) !== JSON.stringify(spoolOrders)) {
			layout.spoolOrders = { ...layout.spoolOrders, [FIELD]: next };
			saveSpoolOrders(layout.spoolOrders);
		}
		sort = 'custom';
	}

	// --- dragging boxes (by the grip only) -------------------------------------------------
	function enableBoxDrag() {
		flushSync(() => (boxesDragDisabled = false));
	}
	function boxConsider(e: CustomEvent<DndEvent<Box>>) {
		dragging = true;
		boxes = e.detail.items;
	}
	function boxFinalize(e: CustomEvent<DndEvent<Box>>) {
		boxes = e.detail.items;
		dragging = false;
		boxesDragDisabled = true;
		saveBoxOrder(boxes.map((b) => b.key));
	}

	// --- material rows ------------------------------------------------------------------------
	let draggedMaterial: string | null = null;
	function moveMaterial(visible: string[], mat: string, by: number) {
		const i = visible.indexOf(mat);
		const j = i + by;
		if (i < 0 || j < 0 || j >= visible.length) return;
		const next = [...visible];
		[next[i], next[j]] = [next[j], next[i]];
		dashboardPrefs.setMaterialOrder(next);
	}
	function dropMaterial(visible: string[], onto: string) {
		const from = draggedMaterial;
		draggedMaterial = null;
		if (!from || from === onto) return;
		const next = visible.filter((m) => m !== from);
		next.splice(next.indexOf(onto), 0, from);
		dashboardPrefs.setMaterialOrder(next);
	}

	// --- adding, renaming and removing boxes ------------------------------------------------
	let editingKey = $state<string | null>(null);
	let editValue = $state('');
	let renameError = $state('');

	function addBox() {
		const existing = new Set(boxes.map((b) => b.key));
		let n = existing.size + 1;
		while (existing.has(m['dashboard.status.newBoxName']({ n }))) n++;
		saveBoxOrder([...boxOrder, m['dashboard.status.newBoxName']({ n })]);
	}
	function startEdit(box: Box) {
		if (box.key === UNASSIGNED) return;
		editingKey = box.key;
		editValue = box.key;
		renameError = '';
	}
	function focusAndSelect(el: HTMLInputElement) {
		el.focus();
		el.select();
	}
	async function commitEdit() {
		if (editingKey === null) return;
		const from = editingKey;
		const to = editValue.trim();
		if (to === from) {
			editingKey = null;
			return;
		}
		if (!to) return void (renameError = m['dashboard.errorEmptyName']());
		if (boxes.some((b) => b.key === to)) return void (renameError = m['dashboard.errorExists']());
		try {
			if (boxes.find((b) => b.key === from)?.count) {
				await spoolSource.renameFieldValue('location', from, to);
				for (const r of active)
					if (r.spool.location === from) inventory.patchSpool(r.spool.id, { location: to });
			}
			if (spoolOrders[from]) {
				const { [from]: carried, ...rest } = spoolOrders;
				layout.spoolOrders = { ...layout.spoolOrders, [FIELD]: { ...rest, [to]: carried } };
				saveSpoolOrders(layout.spoolOrders);
			}
			dashboardPrefs.renameLocation(from, to);
			saveBoxOrder(boxOrder.map((k) => (k === from ? to : k)));
			editingKey = null;
			renameError = '';
		} catch (e) {
			renameError = e instanceof Error ? e.message : m['dashboard.errorRename']();
		}
	}
	function deleteBox(key: string) {
		saveBoxOrder(boxOrder.filter((k) => k !== key));
	}

	// --- presentation helpers ---------------------------------------------------------------------
	const kg = (g: number) => (g / 1000).toFixed(1);
	function badge(tile: Tile): { text: string; low: boolean } | null {
		const s = tile.spools[0];
		if (tile.spools.length > 1)
			return { text: m['dashboard.status.stackBadge']({ n: tile.spools.length }), low: false };
		if (s.unused) return { text: m['dashboard.status.sealedBadge'](), low: false };
		if (s.remaining > 0 && settings.isLow(s.remaining, s.unused))
			return { text: m['dashboard.status.lowBadge'](), low: true };
		return null;
	}
	function grams(s: Spool): string {
		return Math.round(Math.max(0, s.remaining)).toLocaleString();
	}
	function glow(f: Filament): string {
		const c = f.colors[0];
		return c ? `radial-gradient(circle at 50% 34%, #${c.replace('#', '')}2e, transparent 62%)` : 'none';
	}
	const sorts: { key: SortMode; label: () => string }[] = [
		{ key: 'custom', label: m['dashboard.status.order.custom'] },
		{ key: 'remaining', label: m['dashboard.status.order.remaining'] },
		{ key: 'color', label: m['dashboard.status.order.color'] },
		{ key: 'brand', label: m['dashboard.status.order.brand'] }
	];
	const dropTarget = { outline: '2px solid var(--accent)', outlineOffset: '2px', borderRadius: '12px' };
</script>

<svelte:window
	onpointerup={() => {
		if (!dragging) boxesDragDisabled = true;
	}}
/>

<svelte:head>
	<title>{m['documentTitle.dashboard.list']()}</title>
</svelte:head>

<div class="page scroll-y">
	<div class="wrap">
		<div class="toolbar">
			<DashboardTabs />
			<div class="chips">
				<button class="chip" aria-pressed={material === ''} onclick={() => (material = '')}
					>{m['dashboard.status.all']()}</button
				>
				{#each materials as mat (mat)}
					<button class="chip" aria-pressed={material === mat} onclick={() => (material = mat)}>{mat}</button>
				{/each}
				<span class="sep" aria-hidden="true"></span>
				{#each sorts as s (s.key)}
					<button class="chip" aria-pressed={sort === s.key} onclick={() => (sort = s.key)}
						>{s.label()}</button
					>
				{/each}
			</div>
		</div>

		{#if collection.error}
			<p class="note error">{m['dashboard.loadError']({ error: collection.error })}</p>
		{:else if !ready}
			<p class="note">{m['dashboard.loading']()}</p>
		{:else}
			<section class="hero" aria-label={m['dashboard.status.onHand']()}>
				<div class="big">
					<span class="label">{m['dashboard.status.onHand']()}</span>
					<span class="value">{kg(totals.grams)}<span class="unit"> kg</span></span>
				</div>
				<dl class="kpis">
					<div>
						<dt>{m['dashboard.status.kpiActive']()}</dt>
						<dd>{totals.spools}</dd>
					</div>
					<div>
						<dt>{m['dashboard.status.kpiSealed']()}</dt>
						<dd>{totals.sealed}</dd>
					</div>
					<div>
						<dt>{m['dashboard.status.kpiLow']({ grams: settings.lowThreshold })}</dt>
						<dd class="warn">{totals.low}</dd>
					</div>
					<div>
						<dt>{m['dashboard.status.kpiEmpty']()}</dt>
						<dd class="bad">{totals.empty}</dd>
					</div>
				</dl>
			</section>

			<section class="printer" aria-labelledby="printer-title">
				<div class="printer-head">
					<h2 id="printer-title">{m['dashboard.status.printer']()}</h2>
					<span class="sub">
						{printer.model ? `${printer.model} · ` : ''}{m['dashboard.status.printerSource']()}
					</span>
				</div>
				<ul class="slots">
					{#each printer.slots as slot (slot.id)}
						{@const row = slot.spool ? rowOf(slot.spool) : undefined}
						{@const label =
							slot.kind === 'external'
								? m['dashboard.status.external']()
								: multiUnit
									? m['dashboard.status.amsUnitSlot']({ unit: slot.unit.slice(-4), n: slot.slot ?? 0 })
									: m['dashboard.status.amsSlot']({ n: slot.slot ?? 0 })}
						<li>
							{#if row}
								<a class="slot" href={libraryHref('spool', String(row.spool.id))}>
									<Reel
										colors={row.filament.colors}
										name={row.filament.name}
										fraction={fillFraction(row.spool.remaining, row.spool.initial)}
										size={64}
									/>
									<span class="slot-text">
										<span class="slot-label">{label}</span>
										<span class="slot-name">{row.vendor ? `${row.vendor} · ` : ''}{row.filament.name}</span>
										<span class="slot-grams">{grams(row.spool)} g · {row.filament.material}</span>
										<span class="slot-from"
											>{m['dashboard.status.returnsTo']({
												box: row.spool.location || m['dashboard.unassigned']()
											})}</span
										>
									</span>
								</a>
							{:else}
								<div class="slot empty-slot">
									<span class="empty-reel" aria-hidden="true"><span></span></span>
									<span class="slot-text">
										<span class="slot-label">{label}</span>
										<span class="slot-name dim">{m['dashboard.status.emptySlot']()}</span>
									</span>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			</section>

			<div
				class="boxes"
				use:dndzone={{
					items: boxes,
					type: 'box',
					flipDurationMs: FLIP,
					dragDisabled: boxesDragDisabled,
					dropTargetStyle: {}
				}}
				onconsider={(e) => boxConsider(e as CustomEvent<DndEvent<Box>>)}
				onfinalize={(e) => boxFinalize(e as CustomEvent<DndEvent<Box>>)}
			>
				{#each boxes as box, bi (box.id)}
					{@const visibleMats = box.zones.map((z) => z.material ?? '')}
					<section
						class="box"
						animate:flip={{ duration: FLIP }}
						aria-label={box.key || m['dashboard.unassigned']()}
					>
						<header class="box-head">
							<span
								class="grip"
								role="button"
								tabindex="-1"
								aria-label={m['dashboard.reorderGroup']()}
								onpointerdown={enableBoxDrag}><GripVertical size={18} /></span
							>
							{#if editingKey === box.key}
								<input
									class="name-input"
									value={editValue}
									use:focusAndSelect
									oninput={(e) => (editValue = (e.target as HTMLInputElement).value)}
									onblur={commitEdit}
									onkeydown={(e) => {
										if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
										else if (e.key === 'Escape') editingKey = null;
									}}
								/>
							{:else}
								<h2>
									<button class="name" disabled={box.key === UNASSIGNED} onclick={() => startEdit(box)}
										>{box.key || m['dashboard.unassigned']()}</button
									>
								</h2>
							{/if}
							<span class="meta"
								><b>{kg(box.grams)}</b> kg · {m['dashboard.spoolCount']({ count: box.count })}</span
							>
							<button
								class="icon-btn"
								class:on={box.split}
								aria-pressed={box.split}
								title={m['dashboard.status.split']()}
								aria-label={m['dashboard.status.split']()}
								onclick={() => dashboardPrefs.toggleSplit(box.key)}><Rows3 size={15} /></button
							>
							{#if box.count === 0 && box.key !== UNASSIGNED}
								<button
									class="icon-btn"
									title={m['dashboard.deleteGroup']()}
									aria-label={m['dashboard.deleteGroup']()}
									onclick={() => deleteBox(box.key)}><Trash2 size={15} /></button
								>
							{/if}
						</header>
						{#if editingKey === box.key && renameError}
							<p class="rename-error">{renameError}</p>
						{/if}

						{#each box.zones as zone, zi (zone.id)}
							{#if zone.material !== undefined}
								<div
									class="mat-row"
									draggable="true"
									role="group"
									aria-label={zone.material}
									ondragstart={(e) => {
										draggedMaterial = zone.material ?? null;
										e.dataTransfer?.setData('text/plain', zone.material ?? '');
									}}
									ondragover={(e) => draggedMaterial && e.preventDefault()}
									ondrop={(e) => {
										e.preventDefault();
										dropMaterial(visibleMats, zone.material ?? '');
									}}
								>
									<GripVertical size={14} />
									<span class="mat-name">{zone.material}</span>
									<span class="rule"></span>
									<span class="mat-count"
										>{m['dashboard.spoolCount']({
											count: zone.tiles.reduce((a, t) => a + t.spools.length, 0)
										})}</span
									>
									<button
										class="icon-btn small"
										aria-label={m['dashboard.status.moveUp']({ material: zone.material })}
										disabled={zi === 0}
										onclick={() => moveMaterial(visibleMats, zone.material ?? '', -1)}
										><ChevronUp size={14} /></button
									>
									<button
										class="icon-btn small"
										aria-label={m['dashboard.status.moveDown']({ material: zone.material })}
										disabled={zi === box.zones.length - 1}
										onclick={() => moveMaterial(visibleMats, zone.material ?? '', 1)}
										><ChevronDown size={14} /></button
									>
								</div>
							{/if}
							<div
								class="reels"
								use:dndzone={{
									items: zone.tiles,
									type: 'spool',
									flipDurationMs: FLIP,
									dropTargetStyle: dropTarget,
									transformDraggedElement: liftDragged
								}}
								onconsider={(e) => zoneConsider(bi, zi, e as CustomEvent<DndEvent<Tile>>)}
								onfinalize={(e) => zoneFinalize(bi, zi, e as CustomEvent<DndEvent<Tile>>)}
							>
								{#each zone.tiles as tile (tile.id)}
									{@const s = tile.spools[0]}
									{@const b = badge(tile)}
									<a
										class="tile"
										class:shadow={tile[SHADOW_ITEM_MARKER_PROPERTY_NAME]}
										href={libraryHref('spool', String(s.id))}
										draggable="false"
										animate:flip={{ duration: FLIP }}
										style="background-image:{glow(tile.filament)}"
										aria-label={m['dashboard.status.reelLabel']({
											name: `${tile.vendor} ${tile.filament.name}`.trim(),
											material: tile.filament.material,
											grams: weightAuto(Math.max(0, s.remaining))
										})}
									>
										<span class="reel-wrap">
											<Reel
												colors={tile.filament.colors}
												name={tile.filament.name}
												fraction={fillFraction(s.remaining, s.initial)}
												stacked={tile.spools.length > 1}
											>
												{#if b}<span class="badge" class:low={b.low}>{b.text}</span>{/if}
											</Reel>
										</span>
										<span class="grams" class:low={b?.low} class:zero={s.remaining <= 0}
											>{grams(s)}<span class="g"> g</span></span
										>
										<span class="who">{tile.vendor ? `${tile.vendor} · ` : ''}{tile.filament.material}</span>
										<span class="what">{tile.filament.name}</span>
									</a>
								{/each}
							</div>
						{/each}
					</section>
				{/each}
			</div>

			<div class="foot">
				<p>{m['dashboard.status.footnote']()}</p>
				<button class="add" onclick={addBox}><Plus size={14} /> {m['dashboard.status.newBox']()}</button>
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
		gap: 22px;
	}
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.chip {
		font: 500 12.5px var(--font-sans);
		height: 32px;
		padding: 0 13px;
		border-radius: 999px;
		border: 1px solid var(--border-input);
		background: var(--surface);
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
	.sep {
		width: 1px;
		height: 20px;
		background: var(--border);
		margin: 0 4px;
	}
	.note {
		color: var(--text-dim);
		font-size: 13px;
	}
	.note.error {
		color: var(--danger-soft);
	}

	/* --- hero --- */
	.hero {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
	}
	.big {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.label {
		font-size: 13px;
		color: var(--text-dim);
	}
	.value {
		font-size: 52px;
		font-weight: 700;
		line-height: 1;
		letter-spacing: -2px;
	}
	.unit {
		font-size: 22px;
		letter-spacing: 0;
		color: var(--text-dim);
	}
	.kpis {
		display: flex;
		flex-wrap: wrap;
		gap: 28px;
		margin: 0;
	}
	.kpis div {
		display: flex;
		flex-direction: column-reverse;
		gap: 2px;
	}
	.kpis dt {
		font-size: 12px;
		color: var(--text-dim);
	}
	.kpis dd {
		margin: 0;
		font-size: 24px;
		font-weight: 700;
	}
	.kpis .warn {
		color: #e6a040;
	}
	.kpis .bad {
		color: var(--danger-soft);
	}

	/* --- printer --- */
	.printer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 16px 28px;
		padding: 16px 20px;
		border: 1px solid var(--border);
		border-radius: var(--radius-xl, 16px);
		background: var(--surface);
	}
	.printer-head {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 170px;
	}
	h2 {
		margin: 0;
		font-size: 18px;
		font-weight: 700;
	}
	.sub {
		font-size: 12px;
		color: var(--text-dim);
	}
	.slots {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 12px 26px;
	}
	.slot {
		display: flex;
		align-items: center;
		gap: 10px;
		color: inherit;
		text-decoration: none;
		border-radius: var(--radius-md);
		padding: 4px 8px 4px 4px;
	}
	a.slot:hover {
		background: var(--surface-raised);
	}
	.slot-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		max-width: 180px;
	}
	.slot-label {
		font-size: 12px;
		font-weight: 700;
		color: var(--text-2);
	}
	.slot-name {
		font-size: 12px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.slot-from {
		font-size: 11px;
		color: var(--text-dim);
		margin-top: 2px;
	}
	.slot-grams,
	.dim {
		font-size: 12px;
		color: var(--text-dim);
	}
	.empty-reel {
		width: 64px;
		height: 64px;
		border-radius: 50%;
		border: 2px dashed var(--border-strong);
		box-sizing: border-box;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.empty-reel span {
		width: 20px;
		height: 20px;
		border-radius: 50%;
		box-shadow: inset 0 0 0 2px var(--border-strong);
	}

	/* --- boxes --- */
	.boxes {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.box {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-xl, 16px);
		padding: 14px 16px 10px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.box-head {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.grip {
		color: var(--text-faint);
		cursor: grab;
		display: inline-flex;
		touch-action: none;
	}
	.box-head h2 {
		flex: none;
	}
	.name {
		all: unset;
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.3px;
		cursor: text;
		border-radius: 4px;
	}
	.name:not(:disabled):hover {
		background: var(--surface-raised);
	}
	.name:focus-visible {
		outline: 2px solid var(--accent);
	}
	.name-input {
		font: 700 18px var(--font-sans);
		color: inherit;
		background: var(--bg);
		border: 1px solid var(--accent);
		border-radius: 6px;
		padding: 2px 6px;
	}
	.meta {
		margin-left: auto;
		font-size: 13px;
		color: var(--text-dim);
	}
	.meta b {
		color: var(--text);
	}
	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border-radius: var(--radius);
		border: 1px solid var(--border-input);
		background: var(--surface-2);
		color: var(--text-2);
		cursor: pointer;
		padding: 0;
	}
	.icon-btn.small {
		width: 28px;
		height: 28px;
	}
	.icon-btn:disabled {
		opacity: 0.3;
		cursor: default;
	}
	.icon-btn.on {
		border-color: var(--accent);
		color: var(--accent-soft);
	}
	.rename-error {
		margin: 0;
		font-size: 12px;
		color: var(--danger-soft);
	}
	.mat-row {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-dim);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 1px;
		cursor: grab;
		margin-top: 4px;
	}
	.mat-name {
		color: var(--text-2);
	}
	.rule {
		flex: 1;
		height: 1px;
		background: var(--border);
	}
	.mat-count {
		font-weight: 500;
		letter-spacing: 0;
	}

	/* Ten reels to a line; a bigger box simply wraps onto more lines. */
	.reels {
		display: grid;
		grid-template-columns: repeat(10, minmax(0, 1fr));
		gap: 4px;
		min-height: 80px;
		border-radius: 12px;
	}
	@media (max-width: 1180px) {
		.reels {
			grid-template-columns: repeat(5, minmax(0, 1fr));
		}
	}
	@media (max-width: 640px) {
		.reels {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.tile {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 12px 6px 10px;
		border-radius: 14px;
		color: inherit;
		text-decoration: none;
		cursor: grab;
		user-select: none;
		touch-action: none;
		min-width: 0;
		transition: background-color 0.15s;
	}
	.tile:hover {
		background-color: var(--surface-raised);
	}
	.tile:focus-visible {
		outline: 2px solid var(--accent);
	}
	.tile.shadow {
		opacity: 0.25;
	}
	.reel-wrap {
		display: inline-flex;
		transition: transform 0.4s cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	.tile:hover .reel-wrap {
		transform: rotate(-8deg);
	}
	/* The reel being carried: lifted off the board, tilted, spinning. */
	:global(.tile.lifted) {
		transform: rotate(-5deg) scale(1.06);
		background-color: var(--surface-2) !important;
		box-shadow:
			0 26px 56px rgba(0, 0, 0, 0.5),
			0 0 0 1px var(--border-strong);
		cursor: grabbing;
	}
	:global(.tile.lifted .reel-wrap) {
		animation: reel-spin 2.4s linear infinite;
	}
	@keyframes reel-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.reel-wrap,
		.tile:hover .reel-wrap {
			transition: none;
			transform: none;
		}
		:global(.tile.lifted .reel-wrap) {
			animation: none;
		}
	}
	.badge {
		position: absolute;
		right: -6px;
		top: -2px;
		font-size: 11px;
		font-weight: 700;
		padding: 3px 7px;
		border-radius: 999px;
		background: var(--text);
		color: var(--bg-app);
		box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
		white-space: nowrap;
	}
	.badge.low {
		background: #e6a040;
		color: #1a1208;
	}
	.grams {
		font-size: 20px;
		font-weight: 700;
		line-height: 1;
		letter-spacing: -0.5px;
	}
	.grams.low {
		color: #e6a040;
	}
	.grams.zero {
		color: var(--text-dim);
	}
	.g {
		font-size: 12px;
		font-weight: 600;
		color: var(--text-dim);
	}
	.who,
	.what {
		max-width: 100%;
		font-size: 12px;
		text-align: center;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.who {
		font-weight: 600;
		color: var(--text-2);
	}
	.what {
		color: var(--text-dim);
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 12px;
		color: var(--text-dim);
	}
	.foot p {
		margin: 0;
	}
	.add {
		display: flex;
		align-items: center;
		gap: 6px;
		border: 1px dashed var(--accent-border);
		color: var(--accent-link);
		border-radius: var(--radius);
		padding: 7px 12px;
		font-size: 12.5px;
		cursor: pointer;
		background: none;
		font-family: inherit;
	}
	.add:hover {
		border-color: var(--accent);
	}
</style>
