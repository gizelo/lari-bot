import type { Context } from 'grammy';
import type { Household } from '../db/schema.js';
import { getOrCreateHousehold } from '../services/households.js';

export function displayName(from: { first_name: string; username?: string }): string {
  return from.first_name || from.username || 'Без имени';
}

/** Group chats share one ledger; a private chat is the user's personal ledger. */
export async function resolveHousehold(
  ctx: Context,
): Promise<{ household: Household; created: boolean }> {
  const chat = ctx.chat!;
  if (chat.type === 'private') {
    const title = ctx.from ? displayName(ctx.from) : 'Личный учёт';
    return getOrCreateHousehold(chat.id, 'personal', title);
  }
  return getOrCreateHousehold(chat.id, 'group', ('title' in chat && chat.title) || 'Группа');
}

export async function householdOf(ctx: Context): Promise<Household> {
  return (await resolveHousehold(ctx)).household;
}

export const isPersonal = (household: Household) => household.kind === 'personal';
