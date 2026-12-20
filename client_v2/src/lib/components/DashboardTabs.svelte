<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import * as m from '$lib/paraglide/messages';

	// The three dashboard views. Rendered at the top of each, so it reads as part of the
	// page rather than the app's main navigation.
	const tabs = [
		{ href: resolve('/dashboard'), label: m['dashboard.tabs.status'] },
		{ href: resolve('/dashboard/report'), label: m['dashboard.tabs.report'] },
		{ href: resolve('/dashboard/restock'), label: m['dashboard.tabs.restock'] }
	];

	const strip = (p: string) => p.replace(/\/$/, '');
	let here = $derived(strip(page.url.pathname));
</script>

<nav class="tabs" aria-label={m['dashboard.tabs.label']()}>
	{#each tabs as t (t.href)}
		<a
			class="tab"
			class:on={strip(t.href) === here}
			href={t.href}
			aria-current={strip(t.href) === here ? 'page' : undefined}>{t.label()}</a
		>
	{/each}
</nav>

<style>
	.tabs {
		display: inline-flex;
		gap: 4px;
		padding: 4px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--surface);
	}
	.tab {
		padding: 8px 14px;
		border-radius: var(--radius);
		font-size: 13px;
		font-weight: 600;
		color: var(--text-dim);
		text-decoration: none;
		white-space: nowrap;
	}
	.tab:hover {
		color: var(--text);
		background: var(--surface-raised);
	}
	.tab.on {
		color: #fff;
		background: var(--accent-fill);
	}
</style>
