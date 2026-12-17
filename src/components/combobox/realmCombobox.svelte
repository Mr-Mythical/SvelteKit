<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import * as Command from '$lib/components/ui/command/index.js';
	import { Command as CommandPrimitive } from 'bits-ui';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { cn } from '$lib/utils.js';
	import { tick } from 'svelte';
	import { fieldLabelId } from './fieldLabel';

	interface Props {
		options?: Array<{ value: string; label: string }>;
		selectedValue?: string;
		onSelect: (value: string) => void;
		triggerId?: string;
		/**
		 * Id of the element that names the field. Optional: a <label for={triggerId}>
		 * is found on its own.
		 */
		labelId?: string;
		/** Screen-reader name for the field when the page shows no label for it. */
		label?: string;
		/**
		 * Ids of the elements that describe the field (a hint or an error), so a
		 * form's description is read out with the trigger.
		 */
		describedBy?: string;
		class?: string;
		placeholder?: string;
	}

	let {
		options = [],
		selectedValue = '',
		onSelect,
		triggerId = '',
		labelId,
		label,
		describedBy,
		class: className = '',
		placeholder = 'Pick a realm…'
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

	const selectedOption = $derived(options.find((o) => o.value === selectedValue));
	const selectedLabel = $derived(selectedOption?.label ?? placeholder);
	const hasValue = $derived(Boolean(selectedOption));

	function closeAndFocusTrigger(id: string) {
		open = false;
		tick().then(() => {
			document.getElementById(id)?.focus();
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
		aria-describedby={describedBy || undefined}
		data-placeholder={!hasValue ? '' : undefined}
		class={cn(
			"border-input data-placeholder:text-muted-foreground dark:bg-input/30 dark:hover:bg-input/50 focus-visible:border-ring focus-visible:ring-ring/50 flex h-8 w-full items-center justify-between gap-1.5 rounded-lg border bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
			className
		)}
	>
		{#if label}
			<span id={`${triggerId}-name`} class="sr-only">{label}</span>
		{/if}
		<span id={`${triggerId}-label`} class={cn('truncate', !hasValue && 'text-muted-foreground')}>
			{selectedLabel}
		</span>
		<ChevronDownIcon class="text-muted-foreground pointer-events-none size-4" aria-hidden="true" />
	</Popover.Trigger>

	<Popover.Content class="w-72 p-0" align="start">
		<Command.Root>
			<Command.Input placeholder="Search realms…" aria-label="Search realms" />
			<!-- The list is the listbox the search box controls; it also scrolls. -->
			<Command.List class="max-h-[300px]">
				<!-- The search box points its aria-controls at the viewport. -->
				<CommandPrimitive.Viewport>
					<Command.Empty>No realm found.</Command.Empty>
					<Command.Group>
						{#each options as option (option.value)}
							<Command.Item
								value={option.label}
								onSelect={() => {
									handleSelect(option.value);
								}}
								class={cn(
									'flex cursor-pointer items-center p-2 select-none',
									selectedValue === option.value ? 'bg-secondary' : ''
								)}
							>
								<Check
									class={cn('mr-2 h-4 w-4', selectedValue !== option.value && 'text-transparent')}
									aria-hidden="true"
								/>
								{option.label}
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
