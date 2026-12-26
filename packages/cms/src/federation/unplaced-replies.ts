import type { ConversationReader } from '../comments/conversation.ts';
import { removeInboxActivities } from './records.ts';
import type { FederationRecords } from './records.ts';

/** How many replies to something the site does not know are kept, in case it arrives. */
export const MAX_UNPLACED_REPLIES = 2000;

/** How many go at once when there are more, so that the log is not rewritten for each. */
const DROPPED_AT_ONCE = 500;

/**
 * Drop the oldest replies that wait for something the site has never seen, once
 * there are more than {@link MAX_UNPLACED_REPLIES}. A reply its author has taken
 * back counts with them. One that waits for a moderator does not, and neither
 * does one the site is still to store a comment for.
 */
export async function dropOldestUnplaced(
  records: FederationRecords,
  conversation: Pick<ConversationReader, 'documentOf'>,
): Promise<void> {
  const { admin } = records;
  if (admin.countUnheldReplies() <= MAX_UNPLACED_REPLIES) return;

  const replies = admin.listUnheldReplies();
  const targets = new Set(replies.flatMap(({ inReplyTo }) => inReplyTo ?? []));
  const known = [...targets].filter((target) => conversation.documentOf(target) !== undefined);
  const undecided = new Set(admin.listUndecidedRepliesTo(known).map(({ id }) => id));
  const unplaced = replies.filter(({ id }) => !undecided.has(id));
  if (unplaced.length <= MAX_UNPLACED_REPLIES) return;
  await removeInboxActivities(
    records,
    unplaced.slice(0, unplaced.length - MAX_UNPLACED_REPLIES + DROPPED_AT_ONCE),
  );
}
