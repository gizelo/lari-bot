# Lari bot

Telegram bot @LariMoneyBot for expense tracking. A group chat is a shared ledger split equally among members; a private chat is the user's personal ledger. All user-facing text is Russian.

Stack: TypeScript ESM (NodeNext), grammY, Drizzle ORM + postgres-js, Neon Postgres, Vercel serverless (`api/telegram.ts` webhook, `api/cron.ts` monthly summary), vitest, pnpm.

## Commands

- `pnpm check`: typecheck, lint, tests, and prettier. It must pass before every commit, and CI runs it on push.
- `pnpm format`: fix formatting.
- `pnpm db:generate`: create a migration after editing `src/db/schema.ts`. Review the SQL, and hand-edit it for backfills.
- `pnpm db:backup`, then `pnpm db:migrate`: snapshot and migrate. **Local `.env` points at the production Neon database.**
- `pnpm setwebhook https://lari-bot.vercel.app/api/telegram`: webhook and command menus. Rerun it after changing the command lists in `scripts/set-webhook.ts`.

## Layout

- `src/domain/`: pure logic, no I/O. Parser, periods, currencies, default categories, split, balance, formatting. Unit tests cover this layer.
- `src/services/`: database access, plus `render.ts`, which builds messages and keyboards from database state.
- `src/handlers/`: grammY composers. `bot.ts` sets their order; `expense` must stay last because it treats any text with a number as an expense.
- `drizzle/`: SQL migrations and snapshots, applied in journal order.

## Rules that are easy to break

- Relative imports need the `.js` extension, and must be static. Vercel does not bundle dynamic `import('../src/…')`.
- Money is integer minor units. Every expense stores its own `currency`. Never sum or net amounts across currencies; use `Totals` and `transfersByCurrency`.
- All messages use HTML parse mode, so pass user text through `esc()`.
- Rows are soft-deleted (`deleted_at`). `expense_shares` is a membership snapshot taken when the expense is recorded, so never recompute old shares.
- Dates come from the household timezone (`householdTz`), not the server clock. The timezone is set from the currency (`currencyTimezone`); only GEL and EUR are supported.
- Personal ledgers (`kind = 'personal'`) have no balance, payer, or pinned message. Group-only commands go through `groupOnly`.

## Release

Pushing `main` to GitHub (`gizelo/lari-bot`) deploys production on Vercel through the Git integration. When a migration is incompatible with the running code, run `pnpm db:backup` and `pnpm db:migrate` immediately before the push. Check runtime logs afterwards with `npx vercel logs`.

`pnpm dev` (long polling) refuses to start while the production webhook is set. There is only one bot token, so local polling means taking production offline: run `pnpm delwebhook`, test, then `pnpm setwebhook …`.
