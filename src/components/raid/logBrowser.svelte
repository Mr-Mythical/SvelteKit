<script module lang="ts">
	/** The filters a search sends; durations are in seconds, as /api/browse-logs expects. */
	export interface LogSearch {
		bossId?: number;
		minDuration?: number;
		maxDuration?: number;
		healerSpecs?: string[];
	}
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import { Label } from '$lib/components/ui/label';
	import { Input } from '$lib/components/ui/input';
	import * as Select from '$lib/components/ui/select';
	import {
		Card,
		CardContent,
		CardHeader,
		CardTitle,
		CardDescription
	} from '$lib/components/ui/card';
	import { currentSeasonBosses } from '$lib/types/bossData';
	import { classSpecAbilities } from '$lib/types/classData';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Separator } from '$lib/components/ui/separator';

	interface Props {
		loading?: boolean;
		/** Card heading. Left out on /raid, where the section already has one. */
		title?: string;
		description?: string;
		onsearch?: (detail: LogSearch) => void;
	}

	let { loading = false, title, description, onsearch }: Props = $props();

	const bossList = currentSeasonBosses();
	let selectedBossId: number | undefined = $state();
	let selectedBossLabel = $derived(
		selectedBossId ? (bossList.find((b) => b.id === selectedBossId)?.name ?? '') : ''
	);
	// Minutes, as typed. An empty number input binds to null.
	let minDuration: number | null | undefined = $state(undefined);
	let maxDuration: number | null | undefined = $state(undefined);
	let selectedHealerSpecs: string[] = $state([]);
	let validationError = $state('');

	const healerOptions: { value: string; label: string }[] = [];
	for (const className in classSpecAbilities) {
		const specs = classSpecAbilities[className as keyof typeof classSpecAbilities];
		for (const specName in specs) {
			if (['Restoration', 'Preservation', 'Mistweaver', 'Holy', 'Discipline'].includes(specName)) {
				healerOptions.push({
					value: `${className}-${specName}`,
					label: `${className} - ${specName}`
				});
			}
		}
	}
	healerOptions.sort((a, b) => a.label.localeCompare(b.label));

	/** A typed minute value, or null when the field is empty or not a number. */
	function typedMinutes(value: number | null | undefined): number | null {
		return typeof value === 'number' && Number.isFinite(value) ? value : null;
	}

	/** Minutes to whole seconds; empty or 0 means "no limit". */
	function toSeconds(minutes: number | null): number | undefined {
		return minutes != null && minutes > 0 ? Math.round(minutes * 60) : undefined;
	}

	/** Why the durations cannot be searched, or '' when they can. */
	function durationProblem(min: number | null, max: number | null): string {
		if ((min != null && min < 0) || (max != null && max < 0)) {
			return 'Durations cannot be negative.';
		}
		if (min != null && max != null && min > 0 && max > 0 && min > max) {
			return 'The minimum duration is longer than the maximum.';
		}
		return '';
	}

	function handleSearch() {
		const min = typedMinutes(minDuration);
		const max = typedMinutes(maxDuration);
		validationError = durationProblem(min, max);
		if (validationError) return;
		onsearch?.({
			bossId: selectedBossId,
			minDuration: toSeconds(min),
			maxDuration: toSeconds(max),
			healerSpecs: selectedHealerSpecs.length > 0 ? selectedHealerSpecs : undefined
		});
	}

	function handleBossChange(value: string) {
		if (!value) {
			selectedBossId = undefined;
		} else {
			selectedBossId = Number(value);
		}
	}
</script>

<Card class="w-full">
	{#if title || description}
		<CardHeader>
			{#if title}
				<CardTitle>{title}</CardTitle>
			{/if}
			{#if description}
				<CardDescription>{description}</CardDescription>
			{/if}
		</CardHeader>
	{/if}
	<CardContent class="space-y-6">
		<div class="grid grid-cols-1 gap-4 md:grid-cols-3">
			<div class="space-y-2">
				<Label for="boss-select">Boss</Label>
				<Select.Root
					type="single"
					value={selectedBossId != null ? String(selectedBossId) : ''}
					onValueChange={handleBossChange}
				>
					<Select.Trigger id="boss-select" class="w-full">
						{selectedBossLabel || 'Any boss'}
					</Select.Trigger>
					<Select.Content>
						<Select.Item value="" label="Any boss" class="text-muted-foreground italic">
							Any boss
						</Select.Item>
						{#each bossList as boss (boss.id)}
							<Select.Item value={String(boss.id)} label={boss.name}>{boss.name}</Select.Item>
						{/each}
					</Select.Content>
				</Select.Root>
			</div>

			<div class="space-y-2">
				<Label for="min-duration">Min duration</Label>
				<div class="flex items-center space-x-2">
					<Input
						id="min-duration"
						type="number"
						min="0"
						step="0.5"
						placeholder="3"
						bind:value={minDuration}
						aria-invalid={validationError ? true : undefined}
						aria-describedby={validationError ? 'duration-error' : undefined}
						class="w-full"
					/>
					<span class="text-muted-foreground text-sm whitespace-nowrap">minutes</span>
				</div>
			</div>

			<div class="space-y-2">
				<Label for="max-duration">Max duration</Label>
				<div class="flex items-center space-x-2">
					<Input
						id="max-duration"
						type="number"
						min="0"
						step="0.5"
						placeholder="10"
						bind:value={maxDuration}
						aria-invalid={validationError ? true : undefined}
						aria-describedby={validationError ? 'duration-error' : undefined}
						class="w-full"
					/>
					<span class="text-muted-foreground text-sm whitespace-nowrap">minutes</span>
				</div>
			</div>
		</div>
		{#if validationError}
			<p id="duration-error" class="text-destructive text-sm" role="alert">{validationError}</p>
		{/if}

		<Separator />
		<!-- A fieldset and legend, so screen readers announce the checkboxes as one group.
			The legend must be the fieldset's first child; floating it lets the clear
			button share its row. -->
		<fieldset class="space-y-4">
			<legend class="float-left text-base leading-8 font-medium">Healer composition</legend>
			<div class="flex justify-end">
				<Button variant="ghost" size="sm" onclick={() => (selectedHealerSpecs = [])}>
					Clear selection
				</Button>
			</div>

			<div class="clear-both grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
				{#each healerOptions as healer (healer.value)}
					<div class="flex items-center space-x-2">
						<Checkbox
							id={healer.value}
							checked={selectedHealerSpecs.includes(healer.value)}
							onCheckedChange={(checked: boolean) => {
								if (checked) {
									selectedHealerSpecs = [...selectedHealerSpecs, healer.value];
								} else {
									selectedHealerSpecs = selectedHealerSpecs.filter((spec) => spec !== healer.value);
								}
							}}
						/>
						<label
							for={healer.value}
							class="text-sm leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
						>
							{healer.label}
						</label>
					</div>
				{/each}
			</div>
			<p class="text-muted-foreground text-sm">
				{selectedHealerSpecs.length
					? `Selected: ${selectedHealerSpecs.length} healer${selectedHealerSpecs.length > 1 ? 's' : ''}`
					: 'Select healers to filter by composition'}
			</p>
		</fieldset>

		<div class="flex justify-end">
			<Button onclick={handleSearch} disabled={loading} class="min-w-[120px]">
				{#if loading}
					<span class="mr-2 inline-block animate-spin" aria-hidden="true">⟳</span>
					Searching…
				{:else}
					Search logs
				{/if}
			</Button>
		</div>
	</CardContent>
</Card>
