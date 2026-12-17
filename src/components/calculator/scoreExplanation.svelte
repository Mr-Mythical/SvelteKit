<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import * as Table from '$lib/components/ui/table';
	import { FLAGSHIP_ADDON } from '$lib/data/addons';
</script>

<div class="container mx-auto flex flex-col gap-10 p-4 md:px-8 xl:px-40 2xl:px-72">
	<article class="w-full" aria-labelledby="score-explanation">
		<header>
			<h2 id="score-explanation" class="mb-2 text-2xl leading-tight font-extrabold">
				How the Mythic+ score system works in World of Warcraft
			</h2>
			<p class="text-muted-foreground mb-4 text-sm italic">Updated for Midnight Season 2</p>
		</header>

		<section class="mb-8" aria-labelledby="why-mplus-score-matters">
			<h3 id="why-mplus-score-matters" class="mb-2 text-lg font-bold">
				Why your Mythic+ score matters
			</h3>
			<p>
				If you’ve been running Mythic+ dungeons in World of Warcraft, you already know how crucial
				your Mythic+ score can be. Not only does it reflect your progress and skill, but it also
				affects how quickly you can find groups and push higher keys. In this guide, we’ll break
				down exactly how your Mythic+ score is calculated and how you can raise it.
			</p>
		</section>

		<section class="mb-8" aria-labelledby="keystone-base-score">
			<h3 id="keystone-base-score" class="mb-2 text-lg font-bold">
				Keystone levels and base score
			</h3>
			<ul class="mb-4 ml-6 list-disc space-y-1">
				<li>Keystones start at <b>+2</b> and scale infinitely.</li>
				<li>The base score for a <b>+2</b> keystone is <b>155 points</b>.</li>
				<li>Each additional key level adds <b>15 points</b> to the base score.</li>
			</ul>
		</section>

		<section class="mb-8" aria-labelledby="affix-breakpoints">
			<h3 id="affix-breakpoints" class="mb-2 text-lg font-bold">
				Affix breakpoints and bonus points
			</h3>
			<p>
				In Midnight, keystone levels <b>+2 through +6</b> feature
				<b>Lindormi's Guidance</b>. It highlights and weakens select non-boss enemies to help
				players learn a basic route through the dungeon, but it
				<strong>does not affect score</strong>. <br /> <br />
				Besides the base score, clearing certain key levels with new affixes will earn you
				<strong>bonus points</strong>: <b>+5, +7, +10, and +12</b> each award an extra
				<b>15 points</b>
				for the extra difficulty, so push these levels first early in the season. <br /> <br />
				Below is a quick reference for the base score and bonus affix points at each key level:
			</p>
			<Table.Root class="mb-6">
				<Table.Header>
					<Table.Row>
						<Table.Head class="w-1/2">Key level</Table.Head>
						<Table.Head class="w-1/2">Total score</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					<Table.Row>
						<Table.Cell>+2</Table.Cell>
						<Table.Cell>155</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell>+3</Table.Cell>
						<Table.Cell>170</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell>+4</Table.Cell>
						<Table.Cell>185</Table.Cell>
					</Table.Row>
					<Table.Row class="bg-muted/50">
						<Table.Cell>+5</Table.Cell>
						<Table.Cell>215</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell>+6</Table.Cell>
						<Table.Cell>230</Table.Cell>
					</Table.Row>
					<Table.Row class="bg-muted/50">
						<Table.Cell>+7</Table.Cell>
						<Table.Cell>260</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell>+8</Table.Cell>
						<Table.Cell>275</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell>+9</Table.Cell>
						<Table.Cell>290</Table.Cell>
					</Table.Row>
					<Table.Row class="bg-muted/50">
						<Table.Cell>+10</Table.Cell>
						<Table.Cell>320</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell>+11</Table.Cell>
						<Table.Cell>335</Table.Cell>
					</Table.Row>
					<Table.Row class="bg-muted/50">
						<Table.Cell>+12</Table.Cell>
						<Table.Cell>365</Table.Cell>
					</Table.Row>
				</Table.Body>
			</Table.Root>
		</section>

		<section class="mb-8" aria-labelledby="time-bonus">
			<h3 id="time-bonus" class="mb-2 text-lg font-bold">Time bonus (linear from 0 to 40%)</h3>
			<p class="mb-4">
				Completing a Mythic+ dungeon quickly not only awards you an even higher keystone but also
				grants extra score. The time bonus scales linearly from 0% to 40% faster than the par time,
				awarding up to an additional 15 points.
			</p>
			<Table.Root class="mb-6">
				<Table.Header>
					<Table.Row>
						<Table.Head class="w-1/2">Completion speed</Table.Head>
						<Table.Head class="w-1/2">Bonus points</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					<Table.Row>
						<Table.Cell>0% faster (just on time)</Table.Cell>
						<Table.Cell>0</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell>20% faster (2 chests)</Table.Cell>
						<Table.Cell>7.5</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell>40% faster (3 chests)</Table.Cell>
						<Table.Cell>15</Table.Cell>
					</Table.Row>
				</Table.Body>
			</Table.Root>
			<p class="mb-6 italic">
				So a three-chest key scores the same as the next level up timed on par, unless that level
				adds a new affix.
			</p>
		</section>

		<section class="mb-8" aria-labelledby="tools-to-boost-score">
			<h3 id="tools-to-boost-score" class="mb-2 text-lg font-bold">
				Using Mr. Mythical tools to raise your score
			</h3>

			<h4 class="text-md mb-2 font-semibold">In-game tooltip addon</h4>
			<p>
				<Button
					class="text-link p-0 text-[1.03rem] font-bold"
					variant="link"
					href={FLAGSHIP_ADDON.links.curseforge}
					target="_blank"
					rel="noopener noreferrer"
				>
					Download on CurseForge
				</Button>
				or
				<Button
					class="text-link p-0 text-[1.03rem] font-bold"
					variant="link"
					href={FLAGSHIP_ADDON.links.wago}
					target="_blank"
					rel="noopener noreferrer"
				>
					Download on Wago Addons
				</Button>
			</p>
			<p class="mb-4">
				The Mr. Mythical addon gives you enhanced and customisable Mythic+ keystone tooltips with
				instant, detailed information. See dungeon rewards, crest earnings, and your potential score
				directly in tooltips and chat. Browse the full addon suite on the
				<a class="text-link font-semibold" href="/addons">addons page</a>.
			</p>

			<ul class="mb-6 ml-6 list-disc space-y-1">
				<li>Predicted score gains for completing keys</li>
				<li>Potential reward item levels and crests</li>
				<li>Tooltip and chat integration for fast group planning</li>
				<li>Highly customisable display options</li>
			</ul>

			<h4 class="text-md mb-2 font-semibold">Web-based Mythic+ score calculator</h4>
			<p class="mb-4">
				With the calculator on this page you can plan which keys to push. Enter the score you want
				and it works out the dungeon levels at once, so you can plan your keystone runs and share
				the plan with your team. You can also import your own characters and edit their runs to see
				how higher keystones change your score.
			</p>
		</section>

		<section aria-labelledby="tips-for-raising-score">
			<h3 id="tips-for-raising-score" class="mb-2 text-lg font-bold">
				Tips for raising your Mythic+ score
			</h3>
			<Table.Root class="mb-6">
				<Table.Body>
					<Table.Row>
						<Table.Cell class="w-1/3 font-semibold">1. Hit affix breakpoints</Table.Cell>
						<Table.Cell>Clear dungeons at +5, +7, +10 and +12 first</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell class="w-1/3 font-semibold">2. Beat the timer by more</Table.Cell>
						<Table.Cell>Aim for two- and three-chest runs for the most bonus points</Table.Cell>
					</Table.Row>
					<Table.Row>
						<Table.Cell class="w-1/3 font-semibold">3. Use the tools</Table.Cell>
						<Table.Cell>Use the addon and calculator to see your gains as you plan</Table.Cell>
					</Table.Row>
				</Table.Body>
			</Table.Root>
			<p class="mb-6">
				The Mythic+ score system rewards both consistency and speed. With affix breakpoints and
				linear time bonuses, planning matters, which is why I made these tools to help you climb the
				leaderboards.
			</p>
		</section>
	</article>
</div>
