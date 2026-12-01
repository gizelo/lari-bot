import { Composer } from 'grammy';
import { migrateChatId } from '../services/households.js';
import { deactivateMember, ensureMember, registerIfNew } from '../services/members.js';
import { displayName, resolveHousehold } from './context.js';
import { registerVisibleMembers, sendMembersPanel, sendWelcome } from './onboarding.js';

export const membershipComposer = new Composer();

// Telegram may announce a new group both as group_chat_created and as my_chat_member.
const DUPLICATE_WELCOME_WINDOW_MS = 60_000;

membershipComposer.on('my_chat_member', async (ctx) => {
  const { old_chat_member: oldM, new_chat_member: newM } = ctx.myChatMember;
  const wasOut = oldM.status === 'left' || oldM.status === 'kicked';
  const isIn = newM.status === 'member' || newM.status === 'administrator';
  if (!wasOut || !isIn) return;
  const { household, created } = await resolveHousehold(ctx);
  if (!created && Date.now() - household.createdAt.getTime() < DUPLICATE_WELCOME_WINDOW_MS) return;
  await registerVisibleMembers(ctx.api, household, ctx.from);
  await sendWelcome(ctx.api, household);
});

membershipComposer.on('message:group_chat_created', async (ctx) => {
  const { household, created } = await resolveHousehold(ctx);
  if (!created) return;
  await registerVisibleMembers(ctx.api, household, ctx.from);
  await sendWelcome(ctx.api, household);
});

membershipComposer.on('message:new_chat_members', async (ctx) => {
  const humans = ctx.message.new_chat_members.filter((user) => !user.is_bot);
  if (humans.length === 0) return;
  const { household } = await resolveHousehold(ctx);
  for (const user of humans) await ensureMember(household.id, user.id, displayName(user));
  if (household.currency) await sendMembersPanel(ctx.api, household);
});

membershipComposer.on('message:left_chat_member', async (ctx) => {
  const user = ctx.message.left_chat_member;
  if (user.is_bot) return;
  const { household } = await resolveHousehold(ctx);
  await deactivateMember(household.id, user.id);
});

// Telegram changes chat_id when upgrading a group, so move the household to the new ID.
membershipComposer.on('message:migrate_to_chat_id', async (ctx) => {
  await migrateChatId(ctx.chat.id, ctx.message.migrate_to_chat_id);
});

// Anyone who writes in the group joins the split; this is how the bot discovers members.
membershipComposer.on('message', async (ctx, next) => {
  const m = ctx.message;
  if (ctx.from && !ctx.from.is_bot && !m.migrate_to_chat_id && !m.migrate_from_chat_id) {
    const { household } = await resolveHousehold(ctx);
    await registerIfNew(household.id, ctx.from.id, displayName(ctx.from));
  }
  return next();
});
