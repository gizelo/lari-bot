import { loadDotenv } from './env.js';
loadDotenv();

const { createBot } = await import('./bot.js');

const bot = createBot();
const { url } = await bot.api.getWebhookInfo();
if (url) {
  // bot.start() would silently drop the production webhook.
  console.error(
    `Webhook is active (${url}). Run pnpm delwebhook first, and pnpm setwebhook afterwards.`,
  );
  process.exit(1);
}
console.log('Starting Lari with long polling…');
bot.start({
  allowed_updates: ['message', 'edited_message', 'callback_query', 'my_chat_member'],
  onStart: (me) => console.log(`Bot @${me.username} is listening. Press Ctrl+C to stop.`),
});
