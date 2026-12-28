# Mr. Mythical — SvelteKit

Mythic+ rating calculator and raid log analyzer for World of Warcraft.

## What's here

- **Rating calculator** (`/rating-calculator`) — score targeting, keystone breakdowns, and a character import that loads the character's best runs this season from Battle.net (`/api/character-runs`).
- **Raid analytics** (`/raid`) — boss-by-boss log browsing, top-player leaderboards, healer-comp filtering, death hotspots, damage/healing/cast charts.
- **Score goals** — signed-in players save a target score per character; the calculator offers one for the character just imported, and shows progress since the last weekly reset and the keys to time next (`score_goals`, `score_goal_weeks`, `/api/score-goals`).
- **Usage counters** — anonymous daily totals of page views, outbound clicks and key actions (`analytics_daily`, `/api/usage`, `$lib/analytics`). No visitor identifiers are stored. Visitors who send Do Not Track or Global Privacy Control, and crawlers that say what they are (`$lib/bots`), are not counted. A link to another part of the site is counted when it carries `data-track-label="<destination>"` (`next_step`). A visit through a link copied in an addon (`?src=addon`, `?src=grinder`) is counted as an `arrival`, and the tag is then taken out of the address bar; a new source has to be added to `ARRIVAL_SOURCES`. Run `npm run usage:report [days]` to print them.
- **Character pages** (`/character/<region>/<realm>/<name>`, lookup at `/character`) — score, the next keys to run, top farm picks (the gearing model, in the browser), missing enchants and gems, and weekly score history. Score and best runs come from Battle.net's Mythic+ season profile, which also records when each best run was timed and the spec it was timed as. The page's public data is stored in `character_snapshots` and served for two hours (`FRESH_FOR_MS`; crawlers follow the rules under Crawlers below) before the next Battle.net call; an older copy is shown at once while the page fetches a new one. The Refresh button works after 5 minutes. Weekly scores go to `character_score_weeks` (see [Weekly gains](#weekly-gains)). Also shows raid progress (one extra Battle.net call) and the tier set count. Signed-in visitors can set a score goal and toggle Discord reminders from the page; owners (character on their stored Battle.net roster) see their alts, crest and Great Vault plans (inputs stay in the browser), and can hide the page (`character_hidden`). Link previews use a generated share image (`/character/<region>/<realm>/<name>/card.png`, 1200×630 PNG) drawn in plain JS with no WebAssembly and no font parsing at runtime: glyph outlines for Roboto and League Spartan are prepared ahead of time in `src/lib/server/og/fonts/` (regenerate with `npm run card:fonts`). It is drawn from the stored copy only, so preview bots never trigger Battle.net calls; names with characters outside Latin, Cyrillic and Greek fall back to the site logo. The ranks under the score (region, spec and realm) and this week's keys for the Great Vault come from one Raider.IO request, since Battle.net has no ranks and lists only the best run per dungeon; the ranks link to the character's Raider.IO page. The spec rank is for the spec most of the score was timed as. A character whose player signed in also carries one line with the gradient of that player's whole account and its main character (see Public profiles below). Requires migrations `0009` and `0010`; "Played with" needs the player collection below (`0011`).
- **Signed-in home page** (`/`) — the main character's week: score and the gain since the reset, keys this week and Great Vault slots with the reset countdown, the next three keys toward the character's goal (else the next Keystone achievement or the title cutoff, whichever is nearer), the distance to the season title, and the best key for the saved team the main is in (else the latest team). The main is picked in a switcher and stored in `user_profiles.preferences.mainCharacter` (`/api/account/main`); without one it is the highest score on the account. Loaded by `$lib/server/dashboard` and streamed, so the page never waits on Battle.net.
- **This week in Mythic+** (`/week`) — the next reset in every region, this week's affixes, the season title cutoff (top 0.1%) with its history chart, this week's change and a projection, signed-in players' distance to it per character, and the 20 highest keys timed in the region since the reset (from the player collection's leaderboards, over-time runs and hidden characters left out). The region comes from `?region=`, else the visitor's country as Cloudflare reports it. Raider.IO's season cutoffs, affixes and season dates are cached in memory (`$lib/server/raiderioSeason`; the last good copy is kept when Raider.IO fails). The projection is a straight-line fit through the last 14 days of the cutoff, carried to the announced season end, else 4 weeks ahead. Character pages show the same distance to the title.
- **Team planner** (`/team`, also embedded on the calculator page) — up to five characters; dungeons ranked by total score gained across the group, at the group's suggested level or one you pick, shareable by link (`/api/team-plan`). Signed-in players can save a team under a short link, `/t/<code>`, that stays the same all season (`saved_teams`, `/api/teams`, up to 20 teams per account). The owner can change, rename or delete it; other signed-in visitors can save a copy. A saved team keeps the level only if someone picked one; otherwise it is suggested again from current runs each time. The Discord `/team` command posts a saved team's best key. Requires migration `0012`.
- **Guild pages** (`/guild/<region>/<realm>/<guild>`, lookup at `/guild`) — score leaderboard of max-level members with their best timed key, and who gained the most score this week. The roster comes from Battle.net (`guilds`, `guild_members`, scores in `known_characters`); while the page is open it looks up, in batches from the browser, every max-level member not checked since the weekly reset or in the last 6 hours (`/api/guild/refresh`, crawlers excluded). Weekly gains count from the reset (see [Weekly gains](#weekly-gains)). A member whose player signed in carries that player's gradient, unless the player made their profile private (below), and a Players section lists those players under their main character: gradient, their other characters in the guild, the account's size and highest score, and what their characters here gained this week (`$lib/server/guildPlayers`, read on the page's one database connection; nothing is kept in memory, so a profile made private disappears with the next page load). Requires migration `0012`; `0014` adds the index the players lookup uses, and the page works without it. See [Guild pages](#guild-pages).
- **Score colours** — every Mythic+ score on the site (character and guild pages, the calculator's total, goals, the home page, search results, the profile menu, the title cutoff and the share image) is drawn in Raider.IO's colour for it, the colours players see in game through the Raider.IO addon. The scale (`score-tiers`, about 170 steps for the season in `RAIDERIO_SEASON`) is loaded by `$lib/server/raiderioSeason` and sent with every page from the root layout; a colour is looked up when a score is shown and never stored with it (`$lib/calculations/scoreColor`, the `ScoreColor` component). Each worker keeps the scale for 6 hours and Cloudflare's cache shares one copy per data centre, so few requests reach Raider.IO. A page waits at most 400 ms for it; one that comes without it asks `/api/score-tiers` from the browser and takes its colours a moment later. Dark pages use Raider.IO's colours as they are; light pages use a darker shade of the same hue with 4.5:1 contrast on the card colour, like the class colours. Without the scale, scores are plain text.
- **Gradient Grinder** (`/gradient`) — a game for alts: every character on an account lights a stretch of Raider.IO's score colours, and the page scores the gradient out of 100 and names the push that adds the most. The rules are in `$lib/calculations/gradient`: the bar is the season's colour scale laid out by colour (the OKLab distance between neighbouring steps), so every visible change takes the same room; each character lights a 13th of the bar ending at its own colour, or the highest free part below when a higher character already lit that one; worth rises evenly from 1 at the lowest colour to 5 at the highest; the score is the worth lit as a share of the whole bar. Signed-in players see their own max-level characters (those whose page they hid are named, but left out of the gradient, as everywhere else the gradient is shown), everyone can type scores, and a copied link carries the scores only (`/gradient?scores=3250,2900`), no names. The page ends with a leaderboard: the 100 public profiles with the highest gradients, each under its main character. Working it out reads every signed-in account's characters and scores, so the list is stored (`gradient_leaderboard`, migration `0019`) and built again once it is 3 hours old or Raider.IO's colours changed (`$lib/server/gradientLeaderboard`): the first view ever waits for the build, later views get the stored list and the build runs after the response, on its own database connection, one at a time (a request that finds a build running leaves it to that one). The database does the ranking in one statement (`rankedProfiles` in `$lib/db/gradientLeaderboard`), with the profile rules of character and guild pages (`buildProfiles`) and the gradient rules above written in SQL, and returns only the top of the list; the Worker works those few gradients out again in JavaScript and orders them (`$lib/calculations/gradientLeaderboard`). Ranking in the Worker took 70–230 ms of CPU for 2,000 accounts, far over the 10 ms a request gets; this way a build costs it about 1 ms. Up to a few hundred accounts the database finds the scores through an index; from about 2,000 it reads all of `known_characters`, once every 3 hours. A profile made private, a main whose page was hidden, or any character whose page was hidden leaves the list at once, because all three are checked when it is read. Until the table exists the page shows no leaderboard and logs that. Such a link has the site's usual preview. A player shares their own gradient from a character page instead: the gradient line on the page of each of their max-level characters, and the "Copy a link to share it" button on Gradient Grinder (which links the main's page), copy the character page's address with `?gradient`. That address opens the usual page, but its preview is the account's gradient (`/character/<region>/<realm>/<name>/gradient.png`, 1200×630, drawn by `$lib/server/og/gradientCard`): the character's name in its class colour, the gradient score and the bar. The image reads the account as a visitor would, so it is drawn only for a public profile and never for a hidden page; otherwise it redirects to the character's own share image. It uses stored data only, and a finished image is kept in Cloudflare's cache under a key made from what it shows, so a change of a score or of Raider.IO's colours gets a new one. The bar is drawn in steps of one flat colour each, because a card has 256 palette entries and the text takes most of them. The account's scores are kept in `known_characters` like any other character's, so there is no migration. While the page is open the browser asks for them in batches of 20 (`/api/account/scores`, `$lib/server/accountScores`): a character is looked up again after an hour and after each weekly reset, after 5 minutes when the player presses Refresh, and a failed lookup waits 30 minutes.
- **Site search** (header; `/` focuses it) — one box for characters, guilds and saved teams. It reads `Name`, `Name-Realm`, `Name realm region`, guild names, Raider.IO, Armory and site links, and `/t/<code>` team links (`$lib/calculations/siteSearch`). It searches the characters and guilds the site already knows (`known_characters`, `guilds`, by name prefix) and offers a Battle.net lookup for a name on a realm it hasn't seen yet (`/api/search?q=&r=`; `r` is a region hint from the browser's time zone, used when a realm name exists in more than one region). Requires migration `0013` for the prefix indexes.
- **Profile menu and `/profile`** — signed-in visitors open a menu from their name in the header: characters (best score first), saved teams, guilds, and links to Discord, ad-free and sign out (`/api/account`, loaded when the button is hovered or focused, kept for a minute). `/profile` shows all of it, with a Battle.net roster refresh and the Discord and supporter status; signed-out visitors get a sign-in prompt there.
- **Public profiles** — a player's public profile is their main character: the one picked on `/profile` or the home page (`user_profiles.preferences.mainCharacter`, `/api/account/main`), else the highest score among their characters whose page is not hidden (`mainAmong` in `$lib/account/preferences`). There is no page under the BattleTag, and a BattleTag is shown to nobody but its owner. The page of every max-level character on a signed-in account carries one line with the gradient of the whole account, its score, how many characters make it and the main with a link (`$lib/server/publicProfile`, the `AccountGradient` component), and guild pages list the player under the main. A profile is public from the first sign-in, unless its player makes it private on `/profile` (`user_profiles.preferences.publicProfile` is `false` for a private profile, `/api/account/profile`); then only the owner sees the line, marked as private, and guild pages leave the player out. Characters whose page the owner hid are left out of the gradient, the count and the choice of main, and their own page carries no line. A character that two accounts list counts for the account whose character list was read from Battle.net last. For a character nobody signed in with, which is most of them, the lookup is one query. While a character page is open the browser asks for the account's out-of-date scores in batches (`/api/gradient/refresh`, crawlers excluded): a character is looked up again after 6 hours and after each weekly reset. The earlier `/profile/<BattleTag>` pages, their share image and `/api/profile/refresh` are gone and answer 404; the usage counters still store `/profile/page` in place of such an address, so no BattleTag from an old link is kept there. No migration; `0014` adds the index the account lookup uses, and the pages work without it.
- **Supporters** (`/support`) — connect Patreon; active patrons of the campaign get no ads and a supporter badge on their characters. No feature is gated. See [Supporters](#supporters).
- **Discord bot** — slash commands answered by `/api/discord/interactions` using the same server-side calculations as the site, plus a weekly reset message. See [Discord bot](#discord-bot).
- **Account features** — Battle.net OAuth sign-in, recent characters/reports, persisted calculator state. The Auth.js session callback runs on every signed-in request, so it writes the user's profile row (last seen, battletag) at most once an hour per user in each worker (`$lib/server/profileTouch`).

See `PRODUCT.md` for the product brief and `DESIGN.md` (and `DESIGN.json`) for the design system.

## Stack

- SvelteKit + Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`)
- TypeScript strict
- Drizzle ORM on Postgres (postgres-js)
- Auth.js with the Battle.net provider
- Cloudflare Pages / Workers via `wrangler`
- Vitest

## Database

One Postgres database (`DATABASE_USER_URL`) holds both domains:

| Domain             | Purpose                                               | Schema                     | Accessor                            |
| ------------------ | ----------------------------------------------------- | -------------------------- | ----------------------------------- |
| **Raid analytics** | Public spec/healer/composition aggregates, encounters | `src/lib/db/schema.ts`     | `getRaidDb()` from `$lib/db`        |
| **User / auth**    | Auth.js accounts/sessions, recents, linked characters | `src/lib/db/userSchema.ts` | `getUserDb()` from `$lib/db/userDb` |

Both accessors use the shared `createDrizzlePostgres` factory in `src/lib/db/connection.ts`. Every query of a request goes over that request's client (two connections at most), whichever accessor asked: opening a connection takes about three times as long as a query on an open one. A client is never kept for a later request, which Workers do not allow. Each query is still a round trip from the Worker to the database, so a page should start the lookups that do not depend on each other together. Drizzle kit config is [`drizzle.config.ts`](drizzle.config.ts) (both schemas); migrations live under `drizzle/user/`.

### Row level security

Every table has row level security on, with no policies. The site connects with `DATABASE_USER_URL` as the role that owns the tables, and row level security does not hold an owner back. Any other role, such as the `anon` and `authenticated` roles of Supabase's Data API, gets no rows and can change none. Nothing in the site uses the Data API.

Apply `drizzle/user/0016_enable_row_level_security.sql` as the role that owns the tables. Its header has a query that shows the owner and how to undo the change for a table. A new table needs `.enableRLS()` in its definition (the four Auth.js tables are marked below their definitions in `userSchema.ts`, because the Auth.js adapter needs their full type).

### Keeping reads and writes small

Most of the database's disk IO went to a few statements. They are written so that data which did not change is not written again, and so that a read touches only the rows it returns:

- **Guild rosters** (`saveGuildRoster`) — the fetched roster is compared with the stored one (`$lib/calculations/rosterChanges`) and only members who joined, left or changed name, class, level or rank are written. Most of a roster is the same every day.
- **Known characters** (`saveSeenCharacters`) — rosters and leaderboards list the same characters day after day. A character is written only when it is new or its name, class, spec or level changed; `last_seen_at` moves once it is 30 days old (`SEEN_AGAIN_MS`), so it is exact to within a month.
- **Leaderboard crawls** (`saveLeaderboardRuns`) — a crawl first asks which of a leaderboard's runs are stored, and writes only the new runs, their members and those members' characters. A stored run that is missing members (a call that stopped half way) gets them on the next crawl.
- **Guild page** (`getGuildMemberRows`) — scores, runs and the week's row are read for max-level members only; members below max level come from the roster alone. While a visitor's browser looks members up, the page data is read again after the first batch, then at most every 10 seconds, and once at the end; the progress line counts the batches in between.
- **"Played with"** (`playedWith`) — shared runs are counted first, and names and classes are read for the six results only.
- **Score queue** (`charactersDueScore`) — two reads that follow the `(region, score_at)` index and stop at the limit: characters never looked up, then the oldest scores.
- **Character sitemap** — read from a stored list, see [Player collection](#player-collection).
- **List pages** — `/character/top` and `/guild/all` list the characters and guilds of the sitemaps as links, a hundred to a page, so each of those pages has a link from inside the site and is not reachable from the sitemap alone (which a site audit reports as an orphan page). They read what is stored and make no Battle.net call.
- **Titles and descriptions** — titles stay within 60 characters and descriptions between 110 and 160 (`$lib/data/seoCopy`); a test checks every page in `sitemap.xml`.
- **Gradient leaderboard** — a stored list of 100, ranked by the database every 3 hours from all accounts; a view reads those rows only, see Gradient Grinder above.
- **Crawlers** — a crawler's visit to a guild page does not count as a view (views keep a guild in the scheduled refresh). A crawler has a character fetched from Battle.net only when the character is on the sitemap's stored list, and then at most once a day; any other character is served as stored, however old, and one with no stored copy gets a short page from `known_characters`, marked noindex (404 when the database has never seen it). With the character sitemap turned off (`CHARACTER_SITEMAP_MAX=0`) no character is on the list. Without a list to go by (before `0017`, or before the first build) the once-a-day rule applies to every character. A gradient link (`?gradient`) to a character with no stored copy keeps the gradient preview on the short page. A person's visit gets the stored copy at once; when that copy is over two hours old the page then asks for a fetch itself (the refresh action) and shows what comes back, so nobody waits for Battle.net to see the page. A character with no stored copy is fetched before the page is sent. `static/robots.txt` keeps crawlers that gather AI training data off character and guild pages; search engines and AI search crawlers may read them. Crawlers are recognised by their user agent (`$lib/bots`), so one that poses as a browser counts as a person.

Apply `drizzle/user/0015_drop_unneeded_indexes.sql` (three indexes the site does not need; its header says why for each and has a query to check them on the live database), `drizzle/user/0017_sitemap_list.sql` and `drizzle/user/0018_sitemap_list_character_index.sql` (after 0017: finds a character on the list for a crawler's request). `drizzle/user/0019_gradient_leaderboard.sql` adds the stored Gradient Grinder leaderboard. The site works before and after each of them.

`drizzle/user/0020_unused_indexes_and_tokens.sql` drops six indexes no query uses (its header has a query to check them first), empties the Battle.net token columns of `user_profiles` that the site no longer reads or writes, and stops with an error if the database's `lower()` does not lowercase accented letters as JavaScript does (the Gradient Grinder leaderboard depends on that). The site works before and after it.

`drizzle/user/0021_raid_constraint_names.sql` changes nothing in the database: it only brings drizzle-kit's snapshot in line with the names the raid tables already have (its header says why). Apply it like the others so the migration history stays complete.

`src/lib/db/__tests__/sql.integration.test.ts` runs the database modules' SQL against a real Postgres when `TEST_DATABASE_URL` is set: a server where the tests may create and drop a database, never production. It creates a database, applies every migration in `drizzle/user`, and drops it again. CI runs it against a throwaway Postgres 16.

```bash
TEST_DATABASE_URL=postgres://postgres@localhost/postgres TZ=America/New_York npx vitest run src/lib/db
```

Before adding an index, check the plan of the query it is for with `explain (analyze, buffers)` on data of a realistic size: every index on `known_characters` and `guild_members` is written on most updates of those tables. To see what the live database spends its IO on, read `pg_stat_statements` twice, some hours or a day apart, and compare:

```sql
select calls, shared_blks_read, shared_blks_dirtied, shared_blks_written, left(query, 100) as query
from pg_stat_statements
order by shared_blks_read + shared_blks_dirtied desc
limit 25;
```

## Layout conventions

- **`src/routes/api/*`** — server endpoints. Per-fight WCL endpoints (`cast-events`, `damage-events`, `healing-events`, `boss-events`, `death-events`) all funnel through `handleWclFightRequest` in `$lib/server/wclGraphQL`. Aggregate / DB-backed endpoints use `handleApiError(scope, error, clientMessage, status?)` from `$lib/server/logger`.
- **`src/lib/data/siteNav.ts`** — tool names and links shared by the header (Mythic+ and Raid groups, Gearing, Addons), the phone menu, the footer and the error page. Change a name there and every place follows.
- **`src/components/`** — app-specific feature components (`charts/`, `raid/`, `calculator/`, `layout/`, plus top-level pieces like `seo.svelte`).
- **`src/lib/components/ui/`** — generic shadcn-svelte primitives only. Keep these decoupled from app concerns.
- **`src/lib/db/`** — schemas, connection factory, shared data access.
- **`src/lib/data/`** — feature-scoped data access (e.g. `myWowRoster`).
- **`src/lib/server/`** — server-only helpers (logger, API responses, WCL client, score sources).
- **Cloudflare's cache** (`platform.caches.default`) — what it hands back has read-only headers, and `src/hooks.server.ts` sets the security headers on every response from the server function; static files (`static/` and `/_app`) take theirs, and the `/gearing/*` Cache-Control, from the `_headers` file in the project root. A route that returns a kept response reads it with `keptResponse` from `$lib/server/edgeCache`, which hands out a copy that can still be changed; the hook also copies a response that refuses its headers.
- **`src/lib/clientLog.ts`** — client-side logging seam (`logClientError`).

## Local dev

```bash
npm install
npm run dev          # start the dev server
npm run check        # svelte-kit sync + svelte-check (type check)
npm run lint         # Prettier
npm run lint:js      # ESLint
npm run test         # vitest
npm run build        # production build
```

Set these in `.env` (git-ignored) for local dev:

| Variable                                       | What needs it                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `DATABASE_USER_URL`                            | Everything that reads or writes the database.                                                       |
| `AUTH_BATTLENET_ID`, `AUTH_BATTLENET_SECRET`   | Battle.net sign-in.                                                                                 |
| `AUTH_SECRET`                                  | Auth.js sessions.                                                                                   |
| `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET` | Battle.net API calls: character and guild pages, search, the calculator's character import, scores. |
| `WCL_CLIENT_ID`, `WCL_CLIENT_SECRET`           | Warcraft Logs: every raid log tool.                                                                 |

These are optional:

| Variable                                                                                   | Without it                                                                                |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `AUTH_BATTLENET_ISSUER`                                                                    | Sign-in uses the EU Battle.net issuer.                                                    |
| `DISCORD_PUBLIC_KEY`, `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`, `DISCORD_CRON_SECRET` | The Discord bot and its scheduled messages answer 503 (see [Discord bot](#discord-bot)).  |
| `PATREON_CLIENT_ID`, `PATREON_CLIENT_SECRET`, `PATREON_CAMPAIGN_ID`                        | `/support` says connecting Patreon is not available yet.                                  |
| `COLLECTOR_SECRET`                                                                         | The player collection endpoints answer 503 (see [Player collection](#player-collection)). |
| `ADDON_DATA_SECRET`                                                                        | `/api/addon-data` answers 503.                                                            |
| `CHARACTER_SITEMAP_MAX`                                                                    | The character sitemap lists 5,000 characters (`0` turns it off).                          |

`npm run dev` emulates Cloudflare's `platform` through wrangler, but the emulated cache keeps nothing, so nothing is served from Cloudflare's cache there. To try what depends on it, such as the share images, run the production build in Cloudflare's local runtime. Copy the variables into `.dev.vars` (git-ignored, same `NAME=value` lines as `.env`), which wrangler reads, so no secret goes on the command line or into shell history:

```bash
npm run build
npx wrangler pages dev build
```

## Discord bot

The bot has no separate process: Discord calls the site over HTTP.

| Command                               | What it does                                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `/score target`                       | Keystone levels needed for a score.                                                           |
| `/plan character realm region target` | Keys a character should time next to reach a score, and its distance to the season title.     |
| `/link`                               | One-time link (15 minutes) to connect a Discord account to a site account at `/discord/link`. |
| `/goals`                              | Linked users: progress and next keys for each saved score goal.                               |
| `/remind enabled`                     | Turn the weekly reset DM on or off.                                                           |
| `/unlink`                             | Remove the link.                                                                              |
| `/team code`                          | A saved team's best key this week, the next two, and the link. Takes the code or the link.    |
| `/guild-post set guild realm region`  | Manage Server only: post this guild's weekly leaderboard to the channel (5 per server).       |
| `/guild-post stop`                    | Manage Server only: stop the weekly leaderboard in the channel.                               |
| `/week region`                        | The reset, affixes, title cutoff with its projection and the five highest keys this week.     |

`/week` posts publicly. Without a region it uses the linked account's main character, else the region of most of its characters, else a guess from the user's Discord language.

Setup:

1. Create an application with a bot user in the Discord Developer Portal and add the bot to your server with the `applications.commands` and `bot` scopes. Guild pages and saved team pages show an "Add to Discord" link built from `DISCORD_APPLICATION_ID` that asks for View Channel, Send Messages and Embed Links (permissions `19456`), which the weekly guild post needs.
2. Set `DISCORD_PUBLIC_KEY`, `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN` and `DISCORD_CRON_SECRET` (any long random string) in the Cloudflare Pages environment.
3. Apply `drizzle/user/0007_add_discord_links.sql` and deploy.
4. In the portal, set **Interactions Endpoint URL** to `https://mrmythical.com/api/discord/interactions`. Discord verifies it on save.
5. Run `npm run discord:register` to publish the commands (re-run when `src/lib/server/discord/commands.json` changes).

Weekly message: `POST /api/discord/weekly?region=<us|eu|kr|tw>` with `Authorization: Bearer $DISCORD_CRON_SECRET` DMs each linked user with an unreached goal in that region, at most once per week. It only sends in the first 24 hours after the region's reset (US Tuesday 15:00 UTC, EU Wednesday 04:00 UTC, KR/TW Wednesday 23:00 UTC), so it can be called every hour; the [scheduled jobs](#scheduled-jobs) workflow does that. From another scheduler, call it after each reset and repeat while the response has `"remaining": true`, since each call handles a small batch: at most 10 users (`&limit=` up to 10), and it stops before about 40 subrequests, counting Battle.net retries. A user whose goals would not fit is left for the next call (`"remaining": true`). A user is marked before the DM is sent, so a call cut off part-way can't send it twice. A Discord rate limit or outage leaves the user due for a later call within the 24 hours; so does a user whose goals can't be read (a database error, or Battle.net failing for every goal), who gets no message, so that a later call sends real numbers. A Discord rate limit, or two such failures in a row, answers `"remaining": false` with `"retryLater": true`: wait for the next scheduled call. The response also has `"postponed"`, the number of users left due after a brief failure.

```bash
while curl -fsS -X POST -H 'Content-Type: application/json' -H "Authorization: Bearer $DISCORD_CRON_SECRET" \
	"https://mrmythical.com/api/discord/weekly?region=eu" | grep -q '"remaining":true'; do sleep 2; done
```

Discord only delivers the DM to users who share a server with the bot and allow DMs from it.

Weekly guild post: `POST /api/discord/guild-weekly?region=<us|eu|kr|tw>` with the same secret posts last week's biggest gains and the top scores to every channel set up with `/guild-post set`, once per week per channel. A channel's post waits until every max-level member of its guild has been looked up since the reset, since that first lookup closes last week's score, or until 12 hours after the reset, whichever comes first. Call it every hour after each reset, after the guild refresh job below, and repeat while `"remaining": true` (10 channels per call; `&limit=` up to 20). A channel the bot can no longer post in (Discord answers 403 or 404: the bot was removed or lost its permissions, or the channel is gone) has its weekly post removed and counted in `"removed"`; it does not come back on its own, and a server admin has to run `/guild-post set` again. The same happens when the guild is no longer stored. Any other refusal skips the channel for the week, with its error in `discord_guild_posts.last_error`. After a rate limit or outage the channel gets one more try on the next scheduled call (`last_error` is `retry_http_<status>` meanwhile, and the response has `"retryLater": true`); a second failure skips it for the week.

## Player collection

"Played with" and the character sitemap come from Blizzard's public Mythic+ leaderboards (top runs per dungeon, per connected realm, per week). The scores job keeps collected characters' scores current for search results.

1. Apply `drizzle/user/0011_add_player_collection.sql`.
2. Set `COLLECTOR_SECRET` (any long random string). `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` must already be set.
3. Optional: `CHARACTER_SITEMAP_MAX` (default 5000, `0` turns the character sitemap off). Each first crawl of a character page makes several Battle.net calls, so raise it slowly.
4. Apply `drizzle/user/0017_sitemap_list.sql`. The character sitemap lists the highest scores, and finding them reads all of `known_characters`. With this table the site does that once a day and keeps the list (`sitemap_characters`, as many rows as `CHARACTER_SITEMAP_MAX`); a sitemap file is read from the list. A changed `CHARACTER_SITEMAP_MAX` builds the list again at the next request, and a character hidden since the list was built is left out at once. Without the table every sitemap request reads `known_characters` itself, and the log says so. Then apply `drizzle/user/0018_sitemap_list_character_index.sql`: crawlers have a character fetched from Battle.net only when it is on the list, and the index finds it there. Until the list exists, crawlers are served as before.

Schedule two jobs per region (the [scheduled jobs](#scheduled-jobs) workflow runs both every 3 hours). Repeat leaderboard batches while `remaining` is true. For scores, repeat only while `status` is `pending`. A `stalled` batch still has due scores, but should wait for a later run instead of immediately retrying. A character Battle.net did not answer for (a rate limit or an outage) goes back in the queue an hour later, behind the rest, so a few characters that keep failing cannot hold up a region.

```bash
# Leaderboards: up to 2 dungeon leaderboards per call. A finished crawl restarts
# after 12 hours or at the weekly reset, so running this every few hours is enough.
while curl -fsS -X POST -H 'Content-Type: application/json' -H "Authorization: Bearer $COLLECTOR_SECRET" \
	"https://mrmythical.com/api/collect/leaderboards?region=eu&boards=2" | grep -q '"remaining":true'; do sleep 2; done

# Scores: Blizzard Mythic+ score for collected characters with none or one older than 3 days
# (`limit` at most 12 per call).
while curl -fsS -X POST -H 'Content-Type: application/json' -H "Authorization: Bearer $COLLECTOR_SECRET" \
	"https://mrmythical.com/api/collect/scores?region=eu&limit=5" | grep -q '"status":"pending"'; do sleep 2; done
```

A call reads dungeon leaderboards one at a time and stores its place after each one, so a call that is cut off loses at most the leaderboard it was on. It reads up to `boards` of them (at most 2, so a call stays within the free plan's 10 ms of CPU; with retries that is at most 19 subrequests) and starts none after 15 seconds; with the slowest leaderboards that keeps a call within the runner's 45 seconds. Each leaderboard is one Blizzard request and each realm one more for its list of dungeons; a call also reads the token and the current period, and the realm index when a crawl starts, and each of these is tried up to 2 more times when Blizzard asks for a retry. Leaderboards differ a lot in size: a US realm's is about 50 KB, but Korea and Taiwan have five or six connected realms whose leaderboards hold 500 runs each, about 1 MB, so a whole realm there does not fit in one call. The older `realms=N` parameter still works and means `boards=8N`, so it is capped at 2 leaderboards too. Blizzard allows 36,000 requests an hour per client. Runs older than 8 weeks are pruned when a crawl starts. Hidden characters are left out of "Played with" and the sitemap.

## Guild pages

A guild page works on its own: the first visit fetches the roster and the visitor's browser fills in member scores in batches. To keep weekly gains exact between visits, and to have last week's numbers ready for the Discord post, schedule a refresh per region (the [scheduled jobs](#scheduled-jobs) workflow does this every hour):

1. Apply `drizzle/user/0012_add_guilds_and_teams.sql` (also adds saved teams).
2. `COLLECTOR_SECRET`, `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` must be set (see [Player collection](#player-collection)).

```bash
# Every hour per region, so members are checked soon after each reset and every 4 hours.
while curl -fsS -X POST -H 'Content-Type: application/json' -H "Authorization: Bearer $COLLECTOR_SECRET" \
	"https://mrmythical.com/api/collect/guilds?region=eu" | grep -q '"remaining":true'; do sleep 2; done
```

It covers guilds a person viewed in the last 14 days (a crawler's visit does not count) and guilds posted to Discord, oldest roster first. Rosters are fetched again after a day (after an hour when Battle.net fails); members are looked up again after 4 hours and after every weekly reset, and a failed lookup is tried again after 30 minutes. Each call spends at most 30 Battle.net requests (`&budget=` up to 40, for the Workers free plan's 50 subrequests). Guild pages are listed in `/sitemaps/guilds.xml`, an index of files of 2000 (up to 5000 guilds).

## Weekly gains

A character's gain this week is its score now minus its score at the weekly reset (`$lib/calculations/scoreWeeks`). Battle.net records when each best run was timed, so the score at the reset is exact whenever the site has seen the character's runs from before the reset: best runs timed before the reset counted then too, and a dungeon improved since then is taken at the run stored at the last check before it improved (`known_characters.runs`). When no check saw a dungeon's earlier best, the week counts from the first check after the reset instead, and the guild page says "since" that day. When the earlier check was before the reset, the gain counts from that check, since a dungeon may have improved in between.

The first check after a reset also closes last week at the score at the reset, so last week's gain is exact even if the character was last checked days earlier. Rows are in `character_score_weeks`, one per character per week (baseline score and when it applies, and the latest score). Character pages, guild pages, the guild job, the Discord bot and score goals all write them through `$lib/db/characterLookups`.

## Supporters

Supporter status removes ads (the AdSense loader and the banner in the root layout) and shows a supporter badge. Every tool stays free for everyone.

The badge appears on the pages of the characters on the supporter's stored Battle.net roster, next to them in guild leaderboards, and in the supporter's own profile menu. It is on by default; supporters can hide it on `/support` (`user_profiles.preferences.showSupporterBadge`). Badged characters are read once per worker every 10 minutes (`$lib/server/supporterBadges`). A pledge Patreon hasn't confirmed for 35 days shows no badge, and each read re-checks up to 3 pledges not confirmed for a day, so a lapsed pledge loses its badge even if that supporter never comes back.

1. Register an API client at Patreon (Creators → Developers) with redirect URI `https://mrmythical.com/api/patreon/callback`.
2. Set `PATREON_CLIENT_ID`, `PATREON_CLIENT_SECRET` and `PATREON_CAMPAIGN_ID` in the Cloudflare Pages environment. Without them `/support` hides the connect button.
3. Apply `drizzle/user/0008_add_patreon_links.sql`.

A user counts as a supporter while Patreon reports `active_patron` on that campaign. The status is stored and re-checked in the background at most once a day; `/support` has a "Check again" button for someone who just pledged. The Discord role mentioned on `/support` is Patreon's own feature and is configured there.

## Addon data

The Mr. Mythical addons cannot go online, so what they show from the site reaches them in data files. The [leaderboard server](https://github.com/Mr-Mythical/Leaderboard-server) reads `GET /api/addon-data` once a day and writes it into the addons, then tags a release (its README holds the addon data contract; change both together).

- **What it holds** (`$lib/server/addonData`): the season title in each region (cutoff, this week's change, pace, projection, Keystone achievements) and up to 2,000 public profiles with their gradients, ranked by the database exactly like the Gradient Grinder leaderboard (`rankedProfiles`). Supporters are not part of it: the addons show no supporter badge, because Blizzard's addon policy allows no donation requests or advertisements in game and lets nothing there depend on who pays. Private profiles and hidden pages are left out, as everywhere on the site. A part whose source fails comes back empty, is logged and is listed in `failed`; the server then leaves that file alone, so the addons keep the last good data while the other parts still ship.
- **Setup**: set `ADDON_DATA_SECRET` (any long random string) in Cloudflare and the same value on the leaderboard server. Without it the endpoint answers 503; a wrong one gets 401. Responses are never cached.
- **Links from the game**: the addons link to a character as `/character/<region>/<realm>/<name>` with the realm as the game spells it, squashed (`tarrenmill`, `aggraportugues`). `characterKeyFrom` turns any spelling the realm list knows into its slug (`$lib/server/realmSlug`), and the page redirects to its usual address.

## Scheduled jobs

`.github/workflows/scheduled-jobs.yml` calls the site's jobs every hour from GitHub Actions: the guild refresh for every region, then the weekly Discord messages, and every 3 hours the player collection. The runner gives each phase its own wall-clock budget: 14 minutes for guilds, 4 for Discord, and 29 for players. It rotates through the regional queues with one request at a time, with a pause of a second after each call. A queue that is still pending after 300 calls is deferred, except the leaderboard queues: at 2 leaderboards a call a US or EU crawl takes about 350 calls, which have to fit in the four player runs before the crawl restarts after 12 hours, so those wait only 200 ms after a call that left work and stop at 1,000 calls. The Actions summary distinguishes drained queues, budget or call-cap deferrals, and errors or stalls. Deferrals are logged without failing the run, and so is a call the phase deadline cuts off. A timeout, a dropped connection or a 5xx is tried again on the queue's next turn; three in a row end the queue. Those, other HTTP errors, partial results and stalled or unverified score responses fail the run after the other queues get their turn.

1. Add the repository secrets `COLLECTOR_SECRET` and `DISCORD_CRON_SECRET` (Settings → Secrets and variables → Actions) with the same values as in Cloudflare. A phase whose secret is missing is skipped.
2. Optional: the repository variable `SITE_URL` (default `https://mrmythical.com`).

GitHub runs scheduled workflows from the default branch only and may start them some minutes late. In a public repository it turns them off after 60 days without activity; turn the workflow back on in the Actions tab, where it can also be run by hand (Run workflow). Any other scheduler can call the same endpoints with the commands in the sections above.

## New season

The season's dungeons and Raider.IO season live in `src/lib/data/season.ts`: update `RAIDERIO_SEASON`, `RAIDERIO_EXPANSION_ID` and `SEASON_DUNGEONS` (Blizzard's dungeon ids and timers, used for the highest keys on `/week` and to count the upgrades of Battle.net runs). The Battle.net season id follows Blizzard's current season on its own. `FALLBACK_MILESTONES` in `src/lib/calculations/titleCutoff.ts` are the Keystone achievement scores used while Raider.IO is unreachable. Score colours follow `RAIDERIO_SEASON` on their own: Raider.IO publishes a new scale for each season and moves it up as scores rise.

## Deployment

Deployed to Cloudflare Pages via `wrangler.toml`. Build output goes to `build/`.
