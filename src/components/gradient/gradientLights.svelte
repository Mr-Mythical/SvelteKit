<script lang="ts">
	/**
	 * What each character lights on the gradient: its score, the stretch of
	 * colours it lights and what that is worth. Gradient Grinder lists the
	 * characters that light something; a profile lists every character.
	 */
	import ScoreColor from '../scoreColor.svelte';
	import { gainPoints, points, type GradientView } from '$lib/calculations/gradientView';
	import { classColorVar } from '$lib/ui/classColors';

	interface Character {
		name: string;
		href: string;
		realmName: string;
		region: string;
		className: string | null;
		score: number | null;
	}

	interface Props {
		/** Characters with a score, highest first: the order the view's scores were given in. */
		characters: readonly Character[];
		view: GradientView;
		/** Also list the characters no colour is left for. */
		all?: boolean;
		/** Listed last, each with why it lights nothing. */
		others?: readonly { character: Character; note: string }[];
		/** A column with what 100 more score on each character would add. */
		advice?: boolean;
	}

	let { characters, view, all = false, others = [], advice = false }: Props = $props();

	const listed = $derived(all ? characters : characters.slice(0, view.lighting));
	const whole = (n: number) => Math.round(n).toLocaleString('en-US');
</script>

{#snippet who(character: Character)}
	<th scope="row" class="who">
		<a href={character.href} style:color={classColorVar(character.className)}>{character.name}</a>
		<span class="realm">{character.realmName} · {character.region.toUpperCase()}</span>
	</th>
{/snippet}

<div class="table-wrap">
	<table class="lights">
		<thead>
			<tr>
				<th scope="col">Character</th>
				<th scope="col" class="num">Score</th>
				<th scope="col">Lights</th>
				<th scope="col" class="num">Worth</th>
				{#if advice}
					<th scope="col" class="num extra" title="What 100 more score on this character would add"
						>+100 score</th
					>
				{/if}
			</tr>
		</thead>
		<tbody>
			{#each listed as character, i (character.href)}
				{@const light = view.characters[i]}
				<tr>
					{@render who(character)}
					<td class="num score-cell">
						<ScoreColor score={character.score}>{whole(character.score ?? 0)}</ScoreColor>
					</td>
					<td class="lit">
						{#if light?.lights}
							<span class="chip"
								><span class="swatch" style:background-image={light.lights.css}></span></span
							>
							<span class="range">{whole(light.lights.from)} to {whole(light.lights.to)}</span>
							{#if light.below && i > 0}
								<span class="below">under {characters[i - 1].name}</span>
							{/if}
						{:else}
							<span class="none">No colour left</span>
						{/if}
					</td>
					<td class="num worth">{points(light?.worth ?? 0)}</td>
					{#if advice}
						<td class="num extra">{gainPoints(light?.next ?? 0)}</td>
					{/if}
				</tr>
			{/each}
			{#each others as other (other.character.href)}
				<tr>
					{@render who(other.character)}
					<td class="num score-cell none">—</td>
					<td class="lit none">{other.note}</td>
					<td class="num worth none">—</td>
					{#if advice}<td class="num extra"></td>{/if}
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	.table-wrap {
		margin-top: 16px;
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-body);
		font-size: 0.875rem;
	}

	th,
	td {
		padding: 8px 12px;
		text-align: left;
		vertical-align: middle;
		border-bottom: 1px solid hsl(var(--border));
	}

	th:first-child,
	td:first-child {
		padding-left: 0;
	}

	th:last-child,
	td:last-child {
		padding-right: 0;
	}

	thead th {
		font-size: 0.6875rem;
		font-weight: 500;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: hsl(var(--muted-foreground));
		white-space: nowrap;
	}

	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.who {
		font-weight: 400;
	}

	.who a {
		font-family: var(--font-heading);
		font-size: 1rem;
		font-weight: 700;
		text-decoration: none;
	}

	.who a:hover {
		text-decoration: underline;
	}

	.realm {
		display: block;
		font-size: 0.75rem;
		color: hsl(var(--muted-foreground));
	}

	.score-cell,
	.worth {
		font-weight: 700;
	}

	.lit {
		white-space: nowrap;
	}

	.none,
	td.none {
		font-weight: 400;
		color: hsl(var(--muted-foreground));
	}

	/* The colours are made for a dark background: each swatch brings its own. */
	.chip {
		display: inline-block;
		padding: 3px;
		border-radius: 5px;
		background: hsl(0 60% 3%);
		vertical-align: middle;
	}

	.swatch {
		display: block;
		width: 72px;
		height: 12px;
		border-radius: 3px;
		background-repeat: no-repeat;
	}

	.range {
		margin-left: 8px;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.below {
		color: hsl(var(--muted-foreground));
	}

	.below::before {
		content: '·';
		margin: 0 6px 0 2px;
	}

	@media (max-width: 640px) {
		/* Each character becomes two lines: name and score, then what it lights and its worth. */
		thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}

		tr {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 4px 12px;
			padding: 10px 0;
			border-bottom: 1px solid hsl(var(--border));
		}

		th,
		td {
			padding: 0;
			border: 0;
		}

		.extra,
		.worth.none {
			display: none;
		}

		.lit {
			white-space: normal;
		}

		.worth:not(.none)::after {
			content: ' points';
			font-weight: 400;
			color: hsl(var(--muted-foreground));
		}

		.swatch {
			width: 56px;
		}
	}
</style>
