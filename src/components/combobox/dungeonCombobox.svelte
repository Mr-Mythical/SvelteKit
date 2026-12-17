<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
	import * as Command from '$lib/components/ui/command/index.js';
	import { Command as CommandPrimitive } from 'bits-ui';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { cn } from '$lib/utils.js';
	import { tick } from 'svelte';
	import { fieldLabelId } from './fieldLabel';

	interface Props {
		dungeons?: Array<{ value: string; label: string; short_name: string }>;
		selectedValue?: string;
		onSelect: (value: string) => void;
		triggerId?: string;
		/**
		 * Id of the element that names the field. Optional: a <label for={triggerId}>
		 * is found on its own.
		 */
		labelId?: string;
		/** Screen-reader name for the field when the page shows no label, e.g. "Dungeon for row 2". */
		label?: string;
	}

	let {
		dungeons = [],
		selectedValue = '',
		onSelect,
		triggerId = '',
		labelId,
		label
	}: Props = $props();

	let open = $state(false);
	// The page's <label for> is found in the DOM, which only exists after
	// mount, so a $derived (which runs during render) cannot read it.
	// eslint-disable-next-line svelte/prefer-writable-derived -- needs the mounted DOM
	let foundLabelId = $state<string | undefined>();

	$effect(() => {
		foundLabelId = labelId ? undefined : fieldLabelId(triggerId);
	});

	/** The field's name first, then the value shown on the trigger. */
	const labelledBy = $derived(
		[labelId ?? foundLabelId, label ? `${triggerId}-name` : undefined, `${triggerId}-label`]
			.filter(Boolean)
			.join(' ')
	);

	let selected = $derived(dungeons.find((d) => d.value === selectedValue));
	let selectedLabel = $derived(selected?.label ?? 'Pick a dungeon…');

	function closeAndFocusTrigger(triggerId: string) {
		open = false;
		tick().then(() => {
			const triggerElement = document.getElementById(triggerId);
			if (triggerElement) {
				triggerElement.focus();
			}
		});
	}

	function handleSelect(currentValue: string) {
		onSelect(currentValue);
		closeAndFocusTrigger(triggerId);
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		id={triggerId}
		aria-labelledby={labelledBy}
		class={cn(
			'border-input bg-background ring-offset-background focus:ring-ring inline-flex h-8 w-full items-center justify-between rounded-md border px-3 py-2 text-sm whitespace-nowrap focus:ring-2 focus:ring-offset-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 md:h-10 md:px-4 md:text-base'
		)}
	>
		{#if label}
			<span id={`${triggerId}-name`} class="sr-only">{label}</span>
		{/if}
		<span id={`${triggerId}-label`}>
			<span class="hidden md:inline">{selectedLabel}</span>
			<span class="md:hidden">{selected?.short_name ?? selectedLabel}</span>
		</span>
		<ChevronsUpDown
			class="ml-1 h-3 w-3 shrink-0 opacity-50 md:ml-2 md:h-4 md:w-4"
			aria-hidden="true"
		/>
	</Popover.Trigger>

	<Popover.Content class="w-[200px] p-0 md:w-[250px]">
		<Command.Root>
			<Command.Input
				placeholder="Search dungeons…"
				aria-label="Search dungeons"
				class="h-8 px-2 text-sm md:h-9 md:px-3"
			/>
			<!-- The list is the listbox the search box controls. -->
			<Command.List>
				<!-- The search box points its aria-controls at the viewport. -->
				<CommandPrimitive.Viewport>
					<Command.Empty class="p-2 text-sm">No dungeon found.</Command.Empty>
					<Command.Group>
						{#each dungeons as dungeon (dungeon.value)}
							<Command.Item
								value={dungeon.value}
								onSelect={() => handleSelect(dungeon.value)}
								class={cn(
									'flex cursor-pointer items-center px-2 py-1.5 text-sm select-none md:py-2',
									selectedValue === dungeon.value ? 'bg-secondary' : ''
								)}
							>
								<Check
									class={cn('mr-2 h-4 w-4', selectedValue !== dungeon.value && 'text-transparent')}
									aria-hidden="true"
								/>
								<span class="hidden md:inline">{dungeon.label}</span>
								<span class="md:hidden">
									<span class="font-medium">{dungeon.short_name}</span>
									<span class="text-muted-foreground"> - {dungeon.label}</span>
								</span>
							</Command.Item>
						{/each}
					</Command.Group>
				</CommandPrimitive.Viewport>
			</Command.List>
		</Command.Root>
	</Popover.Content>
</Popover.Root>

<style>
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		border: 0;
	}
</style>
