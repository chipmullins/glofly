import { and, eq, inArray, isNotNull, lt, ne } from "drizzle-orm";
import { db } from "../db";
import {
  attachments,
  conversationMembers,
  conversations,
  sessions,
  users,
} from "../db/schema";
import { chatPartnersOf } from "../friends/routes";
import { announcePresence, friendIdsOf } from "../presence";
import { disconnectSessions, emitToUser } from "../realtime";
import { removeFiles } from "../messages/attachments";
import { removeGroupPhoto } from "../messages/routes";
import { storage } from "../storage";
import { campfireFilesOfLeaver, removeStored } from "../campfire/files";
import { constellationsOnAccountRemoval } from "../constellations/routes";
import { endCallsFor } from "../calls/service";
import { sendInBackground } from "../email/send";
import {
  deletionCancelledEmail,
  deletionCompletedEmail,
  deletionScheduledEmail,
} from "../email/templates";

// Deleting an account is a two-step thing, like the design says: "You'll have 30 days to
// change your mind." The account is hidden right away and every device is signed out;
// logging in again within 30 days offers to restore it. After that it's removed for good.

export const DELETION_GRACE_DAYS = 30;

// Emails at each step (Apple asks that people hear when a deletion is done): when
// it's set, if it's restored, and when the account is removed for good.
async function personOf(userId: string) {
  const [u] = await db
    .select({
      email: users.email,
      displayName: users.displayName,
      username: users.username,
    })
    .from(users)
    .where(eq(users.id, userId));
  return u ?? null;
}

/** Tells everyone connected to this person to refresh, so they disappear (or reappear). */
async function tellFriendsAndChats(
  userId: string,
  friends: string[],
  partners: string[],
) {
  for (const id of friends) emitToUser(id, "friends:changed", {});
  for (const id of partners) emitToUser(id, "conversations:changed", {});
}

/** Hides the account, signs out every device, and sets the date it will be removed. */
export async function scheduleDeletion(
  userId: string,
  { email = true }: { email?: boolean } = {},
): Promise<Date> {
  const deleteAfter = new Date(
    Date.now() + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000,
  );
  await db.update(users).set({ deleteAfter }).where(eq(users.id, userId));
  if (email) {
    const person = await personOf(userId);
    if (person)
      sendInBackground(
        deletionScheduledEmail(person, deleteAfter, DELETION_GRACE_DAYS),
      );
  }
  await db.delete(sessions).where(eq(sessions.userId, userId));
  await disconnectSessions(userId);
  await endCallsFor(userId);
  await announcePresence(userId, emitToUser, true);
  await tellFriendsAndChats(
    userId,
    await friendIdsOf(userId),
    await chatPartnersOf(userId),
  );
  return deleteAfter;
}

/**
 * Control → Delete now: removed for good straight away (no 30 days). Signs them out and
 * hides them first, exactly like scheduling, then removes everything.
 */
export async function deleteNow(userId: string): Promise<void> {
  // No "you have 30 days" email: the "deleted" one follows straight away.
  await scheduleDeletion(userId, { email: false });
  await db
    .update(users)
    .set({ deleteAfter: new Date(Date.now() - 1000) })
    .where(eq(users.id, userId));
  await purgeDeletedAccounts(userId);
}

/** Changed their mind: the account comes back exactly as it was. */
export async function cancelDeletion(userId: string): Promise<void> {
  await db.update(users).set({ deleteAfter: null }).where(eq(users.id, userId));
  const person = await personOf(userId);
  if (person) sendInBackground(deletionCancelledEmail(person));
  await tellFriendsAndChats(
    userId,
    await friendIdsOf(userId),
    await chatPartnersOf(userId),
  );
}

/**
 * Removes accounts whose 30 days are up: their profile, photo, friends, blocks, and their
 * direct-message chats (both sides, with every message and file in them).
 */
export async function purgeDeletedAccounts(onlyUserId?: string): Promise<void> {
  const due = await db
    .select({
      id: users.id,
      avatarVersion: users.avatarVersion,
      headerVersion: users.headerVersion,
      email: users.email,
      displayName: users.displayName,
      username: users.username,
    })
    .from(users)
    .where(
      and(
        isNotNull(users.deleteAfter),
        lt(users.deleteAfter, new Date()),
        onlyUserId ? eq(users.id, onlyUserId) : undefined,
      ),
    );

  for (const user of due) {
    const friends = await friendIdsOf(user.id);
    const partners = await chatPartnersOf(user.id);
    // Constellations they own pass to someone else (or go, if nobody else is in them).
    await constellationsOnAccountRemoval(user.id);
    // Campfire: their uploads go with them.
    const campfireKeys = await campfireFilesOfLeaver(user.id);

    // Their direct messages are removed (both sides); group chats just lose them as a member.
    const dms = await db
      .select({ id: conversations.id })
      .from(conversations)
      .innerJoin(
        conversationMembers,
        eq(conversationMembers.conversationId, conversations.id),
      )
      .where(
        and(
          eq(conversationMembers.userId, user.id),
          isNotNull(conversations.dmKey),
        ),
      );
    const dmIds = dms.map((c) => c.id);
    const groupPhotos: { groupId: string; version: string }[] = [];
    const files = dmIds.length
      ? await db
          .select({
            id: attachments.id,
            conversationId: attachments.conversationId,
            kind: attachments.kind,
          })
          .from(attachments)
          .where(inArray(attachments.conversationId, dmIds))
      : [];

    const groups = await db
      .select({ id: conversations.id })
      .from(conversations)
      .innerJoin(
        conversationMembers,
        eq(conversationMembers.conversationId, conversations.id),
      )
      .where(
        and(
          eq(conversationMembers.userId, user.id),
          eq(conversations.kind, "group"),
        ),
      );
    const groupIds = groups.map((g) => g.id);
    // Their messages in groups go with the account, so their photos and files do too.
    if (groupIds.length) {
      files.push(
        ...(await db
          .select({
            id: attachments.id,
            conversationId: attachments.conversationId,
            kind: attachments.kind,
          })
          .from(attachments)
          .where(
            and(
              inArray(attachments.conversationId, groupIds),
              eq(attachments.uploaderId, user.id),
            ),
          )),
      );
    }

    await db.transaction(async (tx) => {
      if (dmIds.length)
        await tx.delete(conversations).where(inArray(conversations.id, dmIds));
      for (const groupId of groupIds) {
        const rest = await tx
          .select({ userId: conversationMembers.userId })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, groupId),
              ne(conversationMembers.userId, user.id),
            ),
          )
          .orderBy(conversationMembers.joinedAt);
        if (!rest.length) {
          // They were the last one in it.
          files.push(
            ...(await tx
              .select({
                id: attachments.id,
                conversationId: attachments.conversationId,
                kind: attachments.kind,
              })
              .from(attachments)
              .where(eq(attachments.conversationId, groupId))),
          );
          const [gone] = await tx
            .delete(conversations)
            .where(eq(conversations.id, groupId))
            .returning({ photoVersion: conversations.photoVersion });
          if (gone?.photoVersion)
            groupPhotos.push({ groupId, version: gone.photoVersion });
        } else {
          // If they made the group, whoever has been in it longest takes over.
          await tx
            .update(conversations)
            .set({ createdBy: rest[0].userId })
            .where(
              and(
                eq(conversations.id, groupId),
                eq(conversations.createdBy, user.id),
              ),
            );
        }
      }
      // Everything else of theirs goes with the account (the database cascades it).
      await tx.delete(users).where(eq(users.id, user.id));
    });

    await removeFiles([...new Map(files.map((f) => [f.id, f])).values()]);
    await removeStored(campfireKeys);
    for (const p of groupPhotos) await removeGroupPhoto(p.groupId, p.version);
    if (user.avatarVersion) {
      await storage
        .remove(`avatars/${user.id}/${user.avatarVersion}.webp`)
        .catch((err) => console.error("Couldn't remove a profile photo", err));
    }
    if (user.headerVersion) {
      await storage
        .remove(`headers/${user.id}/${user.headerVersion}.webp`)
        .catch((err) => console.error("Couldn't remove a profile header", err));
    }
    await tellFriendsAndChats(user.id, friends, partners);
    // Sent after the removal went through (the address is only kept in memory until now).
    sendInBackground(deletionCompletedEmail(user));
    // Demo accounts (1.0.1) go by the hundred: demo/cleanup.ts counts those itself.
    if (!user.email.toLowerCase().endsWith("@demo.glofly.invalid"))
      console.log(
        `Removed an account at the end of its ${DELETION_GRACE_DAYS} days.`,
      );
  }
}
