<script lang="ts">
	// Stands in for svelte-chartjs's <Chart> in tests: jsdom has no canvas
	// drawing, but the attributes the real component spreads onto its
	// <canvas> (role, aria-label) and the data it was given can be checked.
	// The latest data and options are also kept in chartStubState for tests
	// that call the chart's callbacks.
	import { lastChart } from './chartStubState';

	type ChartData = { labels?: unknown[]; datasets?: { label?: string }[] };

	let {
		type: _type,
		data,
		options,
		plugins = [],
		updateMode: _updateMode,
		chart = $bindable(null),
		...rest
	}: {
		type?: string;
		data?: ChartData;
		options?: unknown;
		plugins?: { id?: string }[];
		updateMode?: string;
		chart?: unknown;
		[key: string]: unknown;
	} = $props();

	void chart;

	$effect(() => {
		lastChart.data = data;
		lastChart.options = options;
	});
</script>

<canvas
	{...rest}
	data-testid="chart"
	data-label-count={data?.labels?.length ?? 0}
	data-datasets={(data?.datasets ?? []).map((dataset) => dataset.label ?? '').join('|')}
	data-plugins={plugins.map((plugin) => plugin.id ?? '').join('|')}
></canvas>
