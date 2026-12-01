# Lari — expense tracking Telegram bot

Record an expense with a single message such as `67 кафе`. In a group the bot splits it equally among members, replies with who owes whom, and keeps a pinned balance. In a private chat it keeps the user's personal ledger. Every chat has an independent ledger.

**Stack:** TypeScript, grammY, Drizzle ORM, Neon Postgres, and Vercel Serverless webhooks.

## Using the bot

Add the bot to a group, or write to it privately, and answer one question: the currency. After that:

- `67 кафе`, `кафе 67`, `67.5 продукты`, `113 продукты карфур` — amount, category, optional comment
- `вчера 20 такси`, `24.07 68 продукты` — expenses with a date
- `67` — an uncategorized expense; the bot asks for a category with buttons
- Messages without a number are ignored; editing your message updates the expense
- `/stats [период]`, `/month [07]`, `/last`, `/export [период]`, `/categories`, `/currency`, `/help`
- Groups only: `/balance`, `/settle [20]`, `/members`

A period is a month (`07`, `июль`, `2026-07`), a year (`2026`), a day or a range (`01.07 31.07`), or `неделя`. Without one, `/stats` and `/export` cover all time. `/export` sends every record of the chat (expenses and settlements, with each member's share) plus a monthly summary as CSV.

Nineteen default categories with many synonyms are created for every chat and can be managed with `/categories`. Two currencies are supported for now: lari and euro. Each record keeps the currency it was entered in; `/currency` changes it for new records, and balances and statistics never mix currencies. A group can change its currency only when everyone is settled up. The currency also sets the timezone that decides what “today” means: Tbilisi for lari, Berlin for euro.

Telegram does not let bots list group members, so the bot registers admins when it joins, everyone who joins later, and everyone who writes anything. It shows how many people it has not seen yet and warns on expenses until everyone is in. `🚪 Я больше не участвую` stops new shares while preserving existing debt.

On the first day of every month, the bot posts the previous month's summary to every ledger via Vercel Cron.

## Setup checklist

### 1. BotFather

1. Run `/newbot`, choose the name `Lari` and a username such as `lari_expenses_bot`, then save the token.
2. In `/mybots` → bot → Bot Settings → Group Privacy, select **Turn off**. Otherwise the bot cannot see regular group messages. If it was already in the group, remove and add it again after changing this setting.
3. Command menus are set by `pnpm setwebhook` (step 6).

### 2. Neon

1. Create a Free project at [neon.com](https://neon.com), using PostgreSQL 17 in AWS Frankfurt to match the Vercel region.
2. Copy the pooled connection string into `DATABASE_URL` and the direct connection into `DATABASE_URL_UNPOOLED`. Keep TLS enabled (`sslmode=require`).
3. Keep scale-to-zero enabled. Idle compute sleeps after five minutes and wakes automatically on a new connection. No keep-alive cron is needed.

Free currently includes 0.5 GB of storage and 100 CU-hours per project per month. Monitor usage in the Neon console. Free instant restore covers only six hours; retain independent backups.

### 3. Local development

```bash
cp .env.example .env   # fill in TELEGRAM_BOT_TOKEN and DATABASE_URL
pnpm install
pnpm db:migrate        # apply migrations
pnpm dev               # run long polling without a tunnel
```

`pnpm dev` refuses to start while a webhook is set, because long polling would drop it. With a single bot token, run `pnpm delwebhook` first and `pnpm setwebhook …` afterwards.

### 4. Telegram group

Create a group and add the bot after disabling privacy mode. The bot asks for the currency and registers members as they write. Give the bot admin rights so it can pin the balance message, or pin that message manually.

### 5. Vercel

1. Push the repository to GitHub and connect it to Vercel with Framework set to Other.
2. Add `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (a random string of at least 32 characters, for example from `openssl rand -hex 32`), `DATABASE_URL`, and `CRON_SECRET` in Project Settings → Environment Variables.
3. Deploy the project.

### 6. Webhook

```bash
# TELEGRAM_WEBHOOK_SECRET must be present in both .env and Vercel
pnpm setwebhook https://<project>.vercel.app/api/telegram
```

To verify it, send `67 кафе` to the group and confirm that the bot replies with the balance. To return to local long polling, run `pnpm delwebhook && pnpm dev`.

## Development

```bash
pnpm check         # typecheck, lint, tests, and formatting
pnpm db:generate   # generate a migration after changing src/db/schema.ts
```

## Safe release process

1. Create a logical snapshot with `pnpm db:backup`; `.backups/` is excluded from Git.
2. Review and apply the migration with `pnpm db:migrate`.
3. Deploy, then smoke-test adding, editing, and deleting an expense plus `/balance`, `/stats`, and `/export`, in a group and in a private chat.
4. Check the Telegram webhook and Neon compute status. If the release fails, roll back the Vercel deployment and forward-fix the database schema with another reviewed migration. Restore data from a snapshot only after a separate verification.

The bot uses only a direct server-side Postgres connection. Tables in `public` retain RLS. Neon Auth and the Data API are not enabled; the server uses its private database credentials. Historical Supabase privilege revocations are applied only where the Supabase roles exist.

`pnpm db:backup` writes a consistent snapshot to the ignored `.backups/` directory with owner-only file permissions. Run it before migrations and retain a copy outside the database provider.

Money is stored in integer minor units with the record's currency code. Every expense records a snapshot of participating members in `expense_shares`, so later membership changes do not recalculate history. Records use soft deletion through `deleted_at`, and message buttons remain valid indefinitely.
