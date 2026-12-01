import { Bot } from 'grammy';
import { config } from './config.js';
import { callbacksComposer } from './handlers/callbacks.js';
import { categoriesComposer } from './handlers/categories.js';
import { commandsComposer } from './handlers/commands.js';
import { editComposer } from './handlers/edit.js';
import { expenseComposer } from './handlers/expense.js';
import { membershipComposer } from './handlers/membership.js';
import { reportsComposer } from './handlers/reports.js';
import { setupComposer } from './handlers/setup.js';

let cached: Bot | undefined;

export function createBot(): Bot {
  if (cached) return cached;
  const bot = new Bot(config().TELEGRAM_BOT_TOKEN);

  bot.catch((err) => {
    console.error('Update handling failed', err.error);
  });

  const chats = bot.chatType(['private', 'group', 'supergroup']);
  chats.chatType(['group', 'supergroup']).use(membershipComposer);
  chats.use(setupComposer);
  chats.use(commandsComposer);
  chats.use(reportsComposer);
  chats.use(categoriesComposer);
  chats.use(callbacksComposer);
  chats.use(editComposer);
  chats.use(expenseComposer);

  cached = bot;
  return bot;
}
