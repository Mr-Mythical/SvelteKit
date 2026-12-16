<script lang="ts">
	// Stands in for the boss preview chart in home page tests: it shows the
	// props it was given instead of fetching data.
	let { bossId, difficulty }: { bossId: number; difficulty: string } = $props();
</script>

<div data-testid="preview-chart" data-boss={bossId} data-difficulty={difficulty}></div>
