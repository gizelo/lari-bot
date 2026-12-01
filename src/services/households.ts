import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { categories, households, type Household } from '../db/schema.js';
import { DEFAULT_CATEGORIES } from '../domain/default-categories.js';

export type HouseholdKind = Household['kind'];

export async function getOrCreateHousehold(
  tgChatId: number,
  kind: HouseholdKind,
  title: string,
): Promise<{ household: Household; created: boolean }> {
  const [existing] = await db().select().from(households).where(eq(households.tgChatId, tgChatId));
  if (existing) {
    if (existing.title !== title) {
      await db().update(households).set({ title }).where(eq(households.id, existing.id));
    }
    return { household: { ...existing, title }, created: false };
  }
  const created = await db().transaction(async (tx) => {
    const [row] = await tx
      .insert(households)
      .values({ tgChatId, kind, title })
      .onConflictDoNothing()
      .returning();
    if (!row) return undefined;
    await tx
      .insert(categories)
      .values(
        DEFAULT_CATEGORIES.map((category, position) => ({
          ...category,
          householdId: row.id,
          position,
        })),
      )
      .onConflictDoNothing();
    return row;
  });
  if (created) return { household: created, created: true };
  // A concurrent invocation may have inserted the household first.
  const [row] = await db().select().from(households).where(eq(households.tgChatId, tgChatId));
  if (!row) throw new Error('Household creation race could not be resolved');
  return { household: row, created: false };
}

export async function setHouseholdCurrency(
  householdId: string,
  currency: string,
  timezone: string,
): Promise<void> {
  await db().update(households).set({ currency, timezone }).where(eq(households.id, householdId));
}

export async function setHouseholdTimezone(householdId: string, timezone: string): Promise<void> {
  await db().update(households).set({ timezone }).where(eq(households.id, householdId));
}

export async function setPinnedMessage(householdId: string, messageId: number): Promise<void> {
  await db()
    .update(households)
    .set({ pinnedMessageId: messageId })
    .where(eq(households.id, householdId));
}

export async function migrateChatId(oldChatId: number, newChatId: number): Promise<void> {
  await db()
    .update(households)
    .set({ tgChatId: newChatId })
    .where(eq(households.tgChatId, oldChatId));
}

export async function listHouseholds(): Promise<Household[]> {
  return db().select().from(households).orderBy(households.createdAt);
}
