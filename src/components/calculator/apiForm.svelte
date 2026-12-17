<script lang="ts">
	import * as Form from '$lib/components/ui/form';
	import { Input } from '$lib/components/ui/input';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Button } from '$lib/components/ui/button/';
	import { formSchema, type FormSchema } from '../../routes/rating-calculator/schema';
	import { type Infer, type SuperValidated, superForm } from 'sveltekit-superforms';
	import { zod4Client } from 'sveltekit-superforms/adapters';
	import { toast } from 'svelte-sonner';
	import * as Select from '$lib/components/ui/select/index.js';
	import { apiPopup } from '$lib/stores/calculator';
	import { track } from '$lib/analytics/client';
	import RealmCombobox from '../combobox/realmCombobox.svelte';
	import { realmsForRegion } from '$lib/types/realms';
	import { goto } from '$app/navigation';

	interface Props {
		data: SuperValidated<Infer<FormSchema>>;
	}

	let { data }: Props = $props();

	// svelte-ignore state_referenced_locally
	const form = superForm(data, {
		validators: zod4Client(formSchema),
		// The action only checks the form, so there is no page data to reload.
		invalidateAll: false,
		onUpdated: ({ form: f }) => {
			if (!f.valid) {
				toast.error('Please fix the errors in the form.');
				return;
			}
			const { region, realm, characterName } = f.data;
			track('character_import');
			apiPopup.set(false);

			// The calculator table loads a character named in the URL, with its
			// own toasts and recent-characters entry, so the import goes through
			// it once instead of being fetched here as well.
			const url = new URL(window.location.href);
			url.searchParams.delete('runs');
			url.searchParams.delete('score');
			url.searchParams.set('char', characterName);
			url.searchParams.set('region', region);
			url.searchParams.set('realm', realm);
			void goto(url.pathname + url.search + url.hash, { replaceState: true, noScroll: true });
		}
	});

	const { form: formData, enhance } = form;

	let currentRealmOptions = $derived(realmsForRegion($formData.region ?? 'us'));
</script>

<Dialog.Root bind:open={$apiPopup}>
	<Dialog.Content class="api-dialog sm:max-w-md" showCloseButton={false}>
		<form method="POST" action="/rating-calculator" use:enhance>
			<Dialog.Header class="api-dialog-head">
				<Dialog.Title class="api-dialog-title">Import character</Dialog.Title>
				<Dialog.Description class="api-dialog-copy">
					Best runs this season, from Battle.net
				</Dialog.Description>
			</Dialog.Header>

			<div class="api-dialog-content">
				<Form.Field {form} name="region">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Region</Form.Label>
							<Select.Root
								type="single"
								value={$formData.region}
								onValueChange={(v) => {
									if (!v || v === $formData.region) return;
									$formData.region = v as typeof $formData.region;
									// A realm picked for the old region is not in the new list,
									// and would be imported from the wrong region.
									$formData.realm = '';
								}}
							>
								<Select.Trigger {...props}>
									{$formData.region ? $formData.region.toUpperCase() : 'Select region'}
								</Select.Trigger>
								<Select.Content>
									<Select.Item value="us" label="US" />
									<Select.Item value="eu" label="EU" />
									<Select.Item value="tw" label="TW" />
									<Select.Item value="kr" label="KR" />
								</Select.Content>
							</Select.Root>
							<input hidden bind:value={$formData.region} name={props.name} />
						{/snippet}
					</Form.Control>
					<Form.Description>The region you play on.</Form.Description>
					<Form.FieldErrors />
				</Form.Field>

				<Form.Field {form} name="characterName">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Character</Form.Label>
							<Input {...props} bind:value={$formData.characterName} placeholder="Character name" />
						{/snippet}
					</Form.Control>
					<Form.Description>Your character name.</Form.Description>
					<Form.FieldErrors />
				</Form.Field>

				<Form.Field {form} name="realm">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Realm</Form.Label>
							<!-- The trigger takes the control's id, so the label's for= points at it
							     and the combobox reads its name from that label. The description
							     and any error are attached through aria-describedby. -->
							<RealmCombobox
								options={currentRealmOptions}
								selectedValue={$formData.realm}
								triggerId={props.id}
								describedBy={props['aria-describedby']}
								onSelect={(newValue) => {
									$formData.realm = newValue;
								}}
							/>
							<input hidden bind:value={$formData.realm} name={props.name} />
						{/snippet}
					</Form.Control>
					<Form.Description>The realm your character is on.</Form.Description>
					<Form.FieldErrors />
				</Form.Field>
			</div>

			<Dialog.Footer class="api-dialog-footer">
				<Button class="api-dialog-button" variant="outline" onclick={() => ($apiPopup = false)}>
					Close
				</Button>
				<Form.Button class="api-dialog-button api-dialog-submit">Import</Form.Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<style>
	:global(.api-dialog) {
		max-height: calc(100vh - 32px);
		overflow: auto;
		border-radius: 8px;
	}

	:global(.api-dialog-title) {
		font-family: var(--font-heading);
		font-size: 1.375rem;
		font-weight: 700;
		line-height: 1.15;
		letter-spacing: 0;
	}

	:global(.api-dialog-copy) {
		font-family: var(--font-body);
		font-size: 0.875rem;
		line-height: 1.45;
		color: hsl(var(--muted-foreground));
		margin: 0;
	}

	:global(.api-dialog-content) {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding-block: 18px;
	}

	:global(.api-dialog-footer) {
		display: flex;
		justify-content: flex-end;
		gap: 10px;
		background: hsl(var(--background));
	}

	:global(.api-dialog-button) {
		min-width: 120px;
		min-height: 44px;
		border-radius: 6px;
		font-family: var(--font-body);
		font-size: 0.9375rem;
		font-weight: 500;
	}

	:global(.api-dialog-submit) {
		background: hsl(var(--primary));
		color: hsl(var(--primary-foreground));
	}

	@media (max-width: 520px) {
		:global(.api-dialog-footer) {
			flex-direction: column-reverse;
		}

		:global(.api-dialog-button) {
			width: 100%;
		}
	}
</style>
