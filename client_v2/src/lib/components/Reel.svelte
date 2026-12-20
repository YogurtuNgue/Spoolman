<script lang="ts">
	import { basePaint, finishOf, woundPaint, woundRadius } from '$lib/dashboard/reel';
	import type { Snippet } from 'svelte';

	// A spool seen from the side. The rim is always the filament's color, so a spool that is
	// nearly empty is still recognisable; the wound ring inside shrinks with the filament left.

	interface Props {
		colors: string[] | undefined;
		/** Filament name, read for its finish (silk, matte, translucent, glow). */
		name?: string;
		/** Share of the net filament left, 0…1. */
		fraction: number;
		size?: number;
		/** A second reel peeking out behind: several identical spools stacked. */
		stacked?: boolean;
		children?: Snippet;
	}

	let { colors, name = '', fraction, size = 104, stacked = false, children }: Props = $props();

	let finish = $derived(finishOf(name));
	let inset = $derived(Math.max(3, Math.round(size * 0.067)));
	let hub = $derived(size * 0.17);
	let wound = $derived(woundRadius(fraction, hub, size / 2 - inset - Math.max(1.5, size * 0.03)));
	let rim = $derived(basePaint(colors));
	let glowColor = $derived(colors?.[0] ? `#${colors[0].replace('#', '')}` : 'transparent');
</script>

<span class="reel" style="--d:{size}px">
	{#if stacked}
		<span class="stack" style="background:{rim}"></span>
	{/if}
	<span class="rim" style="background:{rim}"></span>
	<span class="plate" style="inset:{inset}px"></span>
	<span
		class="wound"
		class:glow={finish === 'glow'}
		class:translucent={finish === 'translucent'}
		style="width:{wound * 2}px;height:{wound * 2}px;left:{size / 2 - wound}px;top:{size / 2 -
			wound}px;background:{woundPaint(colors, finish)};--glow:{glowColor}"
	></span>
	<span
		class="hub"
		style="width:{hub * 2}px;height:{hub * 2}px;left:{size / 2 - hub}px;top:{size / 2 - hub}px"
	></span>
	{@render children?.()}
</span>

<style>
	.reel {
		position: relative;
		display: inline-block;
		flex: none;
		width: var(--d);
		height: var(--d);
	}
	.reel > span {
		position: absolute;
		border-radius: 50%;
	}
	.stack {
		inset: 0;
		transform: translate(10%, -5%);
		opacity: 0.45;
		box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.12);
	}
	.rim {
		inset: 0;
		box-shadow:
			inset 0 0 0 1px rgba(255, 255, 255, 0.18),
			0 0 0 1px var(--swatch-border),
			0 6px 14px rgba(0, 0, 0, 0.3);
	}
	.plate {
		background: var(--surface-sunken);
		box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.55);
	}
	.wound {
		box-shadow:
			inset 0 0 0 1px rgba(255, 255, 255, 0.12),
			inset 0 -6px 12px rgba(0, 0, 0, 0.25);
	}
	.wound.translucent {
		opacity: 0.72;
	}
	.wound.glow {
		box-shadow:
			0 0 16px var(--glow),
			inset 0 0 0 1px rgba(255, 255, 255, 0.15);
	}
	.hub {
		background: var(--bg-app);
		box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.16);
	}
</style>
