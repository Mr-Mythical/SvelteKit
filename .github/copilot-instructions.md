# Project instructions

Mr. Mythical is a World of Warcraft Mythic+ and raid site. README.md describes the features and setup, PRODUCT.md the audience and voice, and DESIGN.md the look.

## Stack

- SvelteKit 2 with Svelte 5 runes (`$state`, `$derived`, `$props`, `$effect`). Use `$app/state`, not `$app/stores`.
- TypeScript, Tailwind CSS 4 (the theme is in `src/app.css`), shadcn-svelte components in `src/lib/components/ui`.
- Drizzle ORM over postgres.js. Connections use `prepare: false` because the database sits behind Supabase's transaction pooler.
- Deployed on Cloudflare Pages Functions with `@sveltejs/adapter-cloudflare`.

## Limits to design for

Cloudflare Pages is on the free plan:

- 10 ms of CPU per request, including work passed to `waitUntil`.
- 50 subrequests per request.
- Edge caching only through `platform.caches.default`.

Static files in `static/` are served without running the function, so `src/hooks.server.ts` does not see them.

## Privacy rules

These hold on every page, API route, sitemap, share image and Discord message:

- A character with a `character_hidden` row is shown to nobody but its owner.
- `preferences.publicProfile === false` makes a profile private.
- A BattleTag is shown to nobody but its owner.
- Supporter status only removes ads and shows a badge. It unlocks nothing else.

Never put real players' names or BattleTags in code, tests or logs. Use made-up names in tests.

## Style

- Tabs, single quotes, no trailing commas, 100-character lines (see `.prettierrc`).
- Plain English with British spelling ("colour", "customise") in copy and comments.
- Comments explain why, not what.
- Add or update tests with every change in behaviour.
- Do not add a database index without a query plan that shows it is needed.

## Commands

- `npm run lint`: Prettier check. `npm run format` fixes it.
- `npm run lint:js`: ESLint.
- `npm run check`: `svelte-kit sync` and svelte-check. CI fails on warnings too.
- `npm run test:run`: Vitest. `npm run test:coverage` adds coverage, as CI does.
- `node --test scripts/run-scheduled-jobs.test.mjs scripts/usage-report-days.test.mjs scripts/build-item-icons.test.mjs`: tests for the Node scripts, as CI runs them (Vitest only collects `src/**`). The item-icon test fails when `static/gearing/item-icons-v1.json` is out of date.
- `npm run build`: production build into `build/`. `npm run wrangler` serves it locally.
