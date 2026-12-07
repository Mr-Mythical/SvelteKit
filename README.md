# Mr. Mythical — SvelteKit

Mythic+ rating calculator and raid log analyzer for World of Warcraft.

## What's here

- **Rating calculator** (`/rating-calculator`) — score targeting, keystone breakdowns, character lookups.
- **Raid analytics** (`/raid`) — boss-by-boss log browsing, top-player leaderboards, healer-comp filtering, death hotspots, damage/healing/cast charts.
- **Score goals** — signed-in players save a target score per character; the calculator shows progress since the last weekly reset and the keys to time next (`score_goals`, `score_goal_weeks`, `/api/score-goals`).
- **Usage counters** — anonymous daily totals of page views, outbound clicks and key actions (`analytics_daily`, `/api/usage`, `$lib/analytics`). No visitor identifiers are stored. Run `npm run usage:report [days]` to print them.
- **Character pages** (`/character/<region>/<realm>/<name>`, lookup at `/character`) — score, the next keys to run, top farm picks (the gearing model, in the browser), missing enchants and gems, and weekly score history. Public Battle.net + Raider.IO data is stored in `character_snapshots` and served for 30 minutes before the next API call; the Refresh button works after 5 minutes. Weekly scores go to `character_score_weeks`. Also shows raid progress (one extra Battle.net call) and the tier set count. Signed-in visitors can set a score goal and toggle Discord reminders from the page; owners (character on their stored Battle.net roster) see their alts, crest and Great Vault plans (inputs stay in the browser), and can hide the page (`character_hidden`). Link previews use a generated share image (`/character/<region>/<realm>/<name>/card.png`, 1200×630 PNG) drawn in plain JS with no WebAssembly and no font parsing at runtime: glyph outlines for Roboto and League Spartan are prepared ahead of time in `src/lib/server/og/fonts/` (regenerate with `npm run card:fonts`). It is drawn from the stored copy only, so preview bots never trigger Battle.net calls; names with characters outside Latin, Cyrillic and Greek fall back to the site logo. Requires migrations `0009` and `0010`; ranks and "Played with" need the player collection below (`0011`).
- **Team planner** (`/team`, also embedded on the calculator page) — up to five characters and a key level; dungeons ranked by total score gained across the group, shareable by link (`/api/team-plan`).
- **Supporters** (`/support`) — connect Patreon; active patrons of the campaign get no ads. No feature is gated. See [Supporters](#supporters).
- **Discord bot** — slash commands answered by `/api/discord/interactions` using the same server-side calculations as the site, plus a weekly reset message. See [Discord bot](#discord-bot).
- **Account features** — Battle.net OAuth sign-in, recent characters/reports, persisted calculator state.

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

Both accessors use the shared `createDrizzlePostgres` factory in `src/lib/db/connection.ts`. Drizzle kit config is [`drizzle.config.ts`](drizzle.config.ts) (both schemas); migrations live under `drizzle/user/`.

## Layout conventions

- **`src/routes/api/*`** — server endpoints. Per-fight WCL endpoints (`cast-events`, `damage-events`, `healing-events`, `boss-events`, `death-events`) all funnel through `handleWclFightRequest` in `$lib/server/wclGraphQL`. Aggregate / DB-backed endpoints use `handleApiError(scope, error, clientMessage, status?)` from `$lib/server/logger`.
- **`src/components/`** — app-specific feature components (`charts/`, `raid/`, `calculator/`, `layout/`, plus top-level pieces like `seo.svelte`).
- **`src/lib/components/ui/`** — generic shadcn-svelte primitives only. Keep these decoupled from app concerns.
- **`src/lib/db/`** — schemas, connection factory, shared data access.
- **`src/lib/data/`** — feature-scoped data access (e.g. `myWowRoster`).
- **`src/lib/server/`** — server-only helpers (logger, API responses, WCL client, score sources).
- **`src/lib/utils/clientLog.ts`** — client-side logging seam (`logClientError`, `notifyClientError`).

## Local dev

```bash
npm install
npm run dev          # start the dev server
npm run check        # svelte-check + tsc
npm run test         # vitest
npm run build        # production build
```

Set `DATABASE_USER_URL`, `AUTH_BATTLENET_ID`, `AUTH_BATTLENET_SECRET`, and `AUTH_SECRET` in `.env` for local dev. The `DISCORD_*` and `PATREON_*` variables are optional; without them the bot endpoints return 503 and Patreon connect is hidden.

## Discord bot

The bot has no separate process: Discord calls the site over HTTP.

| Command                               | What it does                                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `/score target`                       | Keystone levels needed for a score.                                                           |
| `/plan character realm region target` | Keys a character should time next to reach a score.                                           |
| `/link`                               | One-time link (15 minutes) to connect a Discord account to a site account at `/discord/link`. |
| `/goals`                              | Linked users: progress and next keys for each saved score goal.                               |
| `/remind enabled`                     | Turn the weekly reset DM on or off.                                                           |
| `/unlink`                             | Remove the link.                                                                              |

Setup:

1. Create an application with a bot user in the Discord Developer Portal and add the bot to your server with the `applications.commands` and `bot` scopes.
2. Set `DISCORD_PUBLIC_KEY`, `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN` and `DISCORD_CRON_SECRET` (any long random string) in the Cloudflare Pages environment.
3. Apply `drizzle/user/0007_add_discord_links.sql` and deploy.
4. In the portal, set **Interactions Endpoint URL** to `https://mrmythical.com/api/discord/interactions`. Discord verifies it on save.
5. Run `npm run discord:register` to publish the commands (re-run when `src/lib/server/discord/commands.json` changes).

Weekly message: `POST /api/discord/weekly?region=<us|eu|kr|tw>` with `Authorization: Bearer $DISCORD_CRON_SECRET` DMs each linked user with an unreached goal in that region, at most once per week. Call it from any scheduler shortly after each region's reset (US Tuesday 15:00 UTC, EU Wednesday 04:00 UTC, KR/TW Wednesday 23:00 UTC) and repeat while the response has `"remaining": true`, since each call handles a small batch:

```bash
while curl -fsS -X POST -H "Authorization: Bearer $DISCORD_CRON_SECRET" \
	"https://mrmythical.com/api/discord/weekly?region=eu" | grep -q '"remaining":true'; do sleep 2; done
```

Discord only delivers the DM to users who share a server with the bot and allow DMs from it.

## Player collection

Character ranks, "Played with" and the character sitemap come from Blizzard's public Mythic+ leaderboards (top runs per dungeon, per connected realm, per week).

1. Apply `drizzle/user/0011_add_player_collection.sql`.
2. Set `COLLECTOR_SECRET` (any long random string). `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` must already be set.
3. Optional: `CHARACTER_SITEMAP_MAX` (default 5000, `0` turns the character sitemap off). Each first crawl of a character page makes several Battle.net calls, so raise it slowly.

Schedule two jobs per region, each repeated while the response has `"remaining": true`:

```bash
# Leaderboards: a few connected realms per call. A finished crawl restarts after
# 12 hours or at the weekly reset, so running this every few hours is enough.
while curl -fsS -X POST -H "Authorization: Bearer $COLLECTOR_SECRET" \
	"https://mrmythical.com/api/collect/leaderboards?region=eu&realms=3" | grep -q '"remaining":true'; do sleep 2; done

# Scores: Blizzard Mythic+ score for collected characters with none or one older than 3 days.
while curl -fsS -X POST -H "Authorization: Bearer $COLLECTOR_SECRET" \
	"https://mrmythical.com/api/collect/scores?region=eu&limit=25" | grep -q '"remaining":true'; do sleep 2; done
```

Each realm costs about 9 Blizzard requests. Keep `realms` at 3–5 on the Workers free plan (50 subrequests per call); the paid plan allows up to 10. Blizzard allows 36,000 requests an hour per client. Runs older than 8 weeks are pruned when a crawl starts. Hidden characters are left out of ranks, "Played with" and the sitemap. Ranks only show once a realm has more than 10 scored characters.

## Supporters

Supporter status only removes ads (the AdSense loader and the banner in the root layout). Every tool stays free for everyone.

1. Register an API client at Patreon (Creators → Developers) with redirect URI `https://mrmythical.com/api/patreon/callback`.
2. Set `PATREON_CLIENT_ID`, `PATREON_CLIENT_SECRET` and `PATREON_CAMPAIGN_ID` in the Cloudflare Pages environment. Without them `/support` hides the connect button.
3. Apply `drizzle/user/0008_add_patreon_links.sql`.

A user counts as a supporter while Patreon reports `active_patron` on that campaign. The status is stored and re-checked in the background at most once a day; `/support` has a "Check again" button for someone who just pledged. The Discord role and polls mentioned on `/support` are Patreon's own features and are configured there.

## Deployment

Deployed to Cloudflare Pages via `wrangler.toml`. Build output goes to `build/`.
