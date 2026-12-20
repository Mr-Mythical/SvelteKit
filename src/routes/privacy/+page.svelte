<script lang="ts">
	import { resolve } from '$app/paths';
	import SEO from '../../components/seo.svelte';
	import Footer from '../../components/layout/footer.svelte';
	import { PAGE_SEO } from '$lib/data/seoCopy';
</script>

<SEO title={PAGE_SEO.privacy.title} description={PAGE_SEO.privacy.description} />

<main class="container mx-auto px-4 py-8">
	<article class="mx-auto max-w-4xl">
		<h1 class="mb-2 text-4xl font-bold">Privacy Policy</h1>
		<p class="mb-4 text-sm italic">Updated: 16-Dec-2026</p>

		<p>
			At Mr. Mythical, we respect your privacy and are committed to protecting it. This Privacy
			Policy explains what data we (and the third-party tools we use) collect, how it’s used, and
			how you can control it. Unless you sign in, we do not collect personal data from you; we use
			Google AdSense for advertising, which may use cookies, and show a RestedXP affiliate banner.
		</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">What Data Is Collected</h2>
		<p>
			If you do not sign in, Mr. Mythical does not collect personal information such as names, email
			addresses, or account details; what we store when you sign in is listed below. We use Google
			AdSense for advertising, which may use cookies to serve relevant ads and measure ad
			performance.
		</p>

		<p class="mt-4">
			To understand which tools are used, we keep anonymous daily totals of page views, of clicks on
			certain buttons and links (links to other sites included), of uses of some features (importing
			a character, saving or removing a goal, planning or saving a team, opening a search result,
			copying a share link, changing your profile's visibility), and of visits that come from a link
			in one of our addons. Our server also counts, the same way, sign-ins and new accounts, linked
			Discord and Patreon accounts, Discord bot commands and weekly Discord messages delivered.
			These totals contain no cookie, IP address, device identifier, or account, so they cannot be
			traced to a visitor. If your browser sends Do Not Track or Global Privacy Control, it sends us
			none of these counts; only the ones our server keeps when you sign in or link an account still
			include you.
		</p>

		<p class="mt-4">
			The raid pages (<code>/raid/…</code>) and the gearing page (<code>/gearing</code>) load
			Wowhead's tooltip script from <code>wow.zamimg.com</code> so item and spell names show
			Wowhead's tooltips, and show item and spell icons from the same server. Like any website your
			browser loads files from, Wowhead receives your IP address and browser details when it does.
			The This Week page (<code>/week</code>) shows affix icons straight from Raider.IO's server (<code>
				cdn.raiderio.net
			</code>), which likewise receives your IP address and browser details.
		</p>
		<p class="mt-4">
			If you sign in with Battle.net and save a score goal, we store the character, your target, and
			that character's Mythic+ score over time so we can show your progress. Removing a goal deletes
			it. A goal on someone else's character whose owner hides its page is no longer shown to you,
			on the site or in Discord.
		</p>

		<p class="mt-4">
			If you link your Discord account with the <code>/link</code> command, we store your Discord
			user ID next to your account so the bot can show your goals and send you a weekly message. The
			<code>/unlink</code> command deletes it. Until you use it, the code <code>/link</code> gives you
			is stored with your Discord user ID and username; it stops working after 15 minutes. It is deleted
			when you use it or ask for a new one, and an expired code is deleted the next time anyone asks for
			a code.
		</p>

		<p class="mt-4">
			If you connect Patreon, we store your Patreon user ID, whether you have an active pledge to
			Mr. Mythical, and the access tokens Patreon issues so we can re-check that. We use it to
			switch ads off for supporters and to show a supporter badge on the characters on your
			Battle.net account, on their pages and in guild leaderboards. You can hide the badge on the
			Support page. Disconnecting there deletes it all.
		</p>

		<p class="mt-4">
			Character pages (<code>/character/…</code>) show public game data from Battle.net (class,
			spec, guild, equipped gear, and Mythic+ runs and score) and Raider.IO (ranks and this week's
			keys). When a character page is opened, we keep a copy of that public data and the character's
			weekly score so the page loads quickly and can show progress over time. It is not linked to
			any account. If you sign in with Battle.net and the character is on your account, you can hide
			its page; hidden pages are only shown to you and are left out of guild leaderboards and
			search. Crest counts and addon exports you enter on a character page stay in your browser and
			are not sent to us.
		</p>

		<p class="mt-4">
			To show who characters play with, we also read Blizzard's public Mythic+ leaderboards. We keep
			the runs listed there for about eight weeks. The name, realm, class, spec and public Mythic+
			score of each character in those runs are kept with no time limit, so the character can be
			found through the site's search. Hiding a character's page also leaves it out of these lists.
		</p>

		<p class="mt-4">
			Guild pages (<code>/guild/…</code>) show a guild's public Battle.net roster with each member's
			public Mythic+ score and runs. When a guild page is opened, we keep that roster (character
			names, realms, classes, levels and guild ranks) and the members' scores and weekly score
			changes. They are refreshed while the page is open, and every few hours for guilds viewed in
			the last two weeks or posted to Discord. Hidden characters are left out. Members whose player
			signed in here are also shown with that player's gradient, and a Players list names each such
			player by their main character, unless the player made their profile private (see below).
		</p>

		<p class="mt-4">
			If you open Gradient Grinder (<code>/gradient</code>) while signed in with Battle.net, we look
			up the public Mythic+ score of each max-level character on your account and keep it the way a
			character page does, along with the character's name, realm and class. On their own these
			copies are not linked to your account, and the characters can then be found through the site's
			search like any other character. Hidden characters stay hidden. A link you copy for scores you
			typed carries the scores only, never character names. A link to share your own gradient opens
			the page of one of your characters (on Gradient Grinder, your main's), and is offered only
			while your profile is public.
		</p>

		<p class="mt-4">
			When you sign in with Battle.net, we store your BattleTag, your Battle.net account ID, the
			access tokens Battle.net issues, and the list of your max-level characters (name, realm,
			level, class, race, faction and guild), so the site can show you your own characters. Your
			BattleTag is shown to you alone. We also note when you last visited, and keep the last six
			characters you imported into the score calculator, the last six Warcraft Logs reports you
			opened and your last score calculator setup, so they follow you to other devices. Signing in
			also gives you a public profile, which is your main character: the one you picked, or else the
			one with your highest Mythic+ score. Unless you make the profile private on your profile page,
			the page of each of your max-level characters shows the gradient your characters make
			together, how many characters that is and the name of your main with a link to its page, and
			guild pages list you under your main with your gradient and your characters in that guild. If
			your gradient is among the 100 highest, the Gradient Grinder leaderboard lists it under your
			main, with how many characters make it. Anyone who opens the page of one of your characters
			can therefore see that it is on the same account as your main. The same holds for a link you
			share with <code>?gradient</code>: its preview shows your gradient under that character's
			name. Characters whose page you hid are left out of all of it. While one of these pages is
			open, we look up your characters' scores the way a guild page does. Making the profile private
			removes all of this from the site at once, for everyone but you.
		</p>

		<p class="mt-4">
			The Mr. Mythical addons show gradients in game, and addons cannot go online, so once a day the
			public profiles with the 2,000 highest gradients are written into the addons' data files. If
			yours is one of them, the files hold your main (region, realm, name and class), your gradient,
			and the region, realm, name and Mythic+ score of each of your characters that has a score.
			That list of characters is more than any page of the site shows together: anyone with the
			addon files can see which characters are on the same account. Characters whose page you hid
			are left out. Making the profile private leaves you out of the next day's files, but copies
			people have already downloaded stay as they are until they download newer files, and we cannot
			recall them.
		</p>

		<p class="mt-4">
			If someone with the Manage Server permission sets up a weekly guild leaderboard in a Discord
			channel with <code>/guild-post</code>, we store the Discord server and channel IDs, the guild,
			and the Discord user ID of the person who set it up. <code>/guild-post stop</code> deletes it.
		</p>

		<p class="mt-4">
			If you sign in and save a team, we store its name, its characters and, if you picked one, its
			key level, linked to your account. Anyone with the team's link can see its name and
			characters, but not who saved it. Deleting the team removes it and its link.
		</p>

		<p class="mt-4">
			If you pick a main character, on the home page or on your profile page, we store that choice
			with your account. The This week in Mythic+ page (<code>/week</code>) picks a region from the
			country your connection comes from, as our host Cloudflare reports it, and the Discord
			<code>/week</code> command may use the language of your Discord app the same way. Neither is stored.
		</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">How This Information Is Used</h2>
		<p>
			What we store is used only for the features each paragraph above describes: your goals and
			their progress, your teams, the Discord bot, ads switched off and a badge for supporters, the
			character, guild and profile pages, and the gradients in the addons. It is never used for ads
			or for profiling or tracking you across other websites, and we do not share it with
			advertisers or sell it.
		</p>
		<p class="mt-4">Google AdSense uses its own cookies to:</p>
		<ul class="ml-6 list-disc">
			<li>Serve relevant advertisements to users</li>
			<li>Measure ad performance and effectiveness</li>
			<li>Prevent fraud and abuse in advertising</li>
		</ul>
		<p class="mt-4">
			Google may use these cookies to personalise ads based on your visits to other sites; you can
			turn that off in
			<a
				class="text-link font-semibold"
				href="https://adssettings.google.com"
				target="_blank"
				rel="noopener noreferrer"
			>
				Google's Ad Settings
			</a>.
		</p>
		<p class="mt-4">
			Visitors who are not supporters also see a banner that is a RestedXP affiliate (referral)
			link: we may earn a commission on purchases made through it. Clicking it opens
			<code>shop.restedxp.com</code> in a new tab, and the link is sent without a referrer, so RestedXP
			is not told which page you came from. The banner's images are served by Mr. Mythical and set no
			cookies.
		</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">Your Rights</h2>
		<p>Under various data protection laws, you have the right to:</p>
		<ul class="ml-6 list-disc">
			<li>Access any data we hold about you</li>
			<li>Have it corrected or deleted</li>
			<li>Object to how we use it</li>
		</ul>
		<p class="mt-4">
			Much of it you can remove yourself: remove a goal or delete a team, run
			<code>/unlink</code> in Discord, disconnect Patreon on the Support page, hide a character's
			page, or make your profile private on your profile page. For anything else, including a copy
			of your data or deleting your account and everything linked to it, email
			<a class="text-link font-semibold" href="mailto:mythical@mrmythical.com">
				mythical@mrmythical.com
			</a>.
		</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">Cookies</h2>
		<p>
			Mr. Mythical sets its own cookies only to protect sign-in and keep you signed in, and while
			you connect Patreon; none of them is used for ads or tracking. Unless you are a supporter,
			Google AdSense also uses cookies to serve relevant ads and measure ad performance. The
			<a class="text-link font-semibold" href={resolve('/cookie')}>Cookie Policy</a> lists each cookie.
			The site does not ask for cookie consent: you can block or delete cookies in your browser, and turn
			off personalised ads in Google's Ad Settings.
		</p>

		<h2 class="mt-4 mb-4 text-xl font-bold">Privacy Policy Contact</h2>
		<p>
			If you have questions or concerns about this privacy policy, please contact
			<a class="text-link font-semibold" href="mailto:mythical@mrmythical.com">
				mythical@mrmythical.com
			</a>.
		</p>
	</article>
</main>

<Footer />
