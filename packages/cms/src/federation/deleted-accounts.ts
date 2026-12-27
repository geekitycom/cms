import { deleteComment } from '../comments/records.ts';
import type { PostComment } from '../store/admin-store.ts';
import { revokeQuotes, undoneRequests } from './quotes.ts';
import { removeFollower, removeLinesOfDeleted } from './records.ts';
import type { FederationRecords } from './records.ts';

/**
 * Removes what an account leaves in the site's files after it deletes itself or one
 * of its notes.
 *
 * The `Delete` is logged first, and the log then shows nothing the account sent
 * before it. The followers, comments and quote approvals are separate files that
 * change afterwards. When the site stops in between, {@link finishWithdrawals}
 * completes the work on the next start.
 *
 * An account can return under the same id, so only what is older than the `Delete`
 * is removed.
 */

/**
 * Drop the stored comments of an account that deletes itself now, and its waiting
 * edits. A comment whose note is in the log arrived after the `Delete` and stays.
 */
export async function dropCommentsOfDeleted(
  records: FederationRecords,
  actorId: string,
): Promise<void> {
  await dropComments(
    records,
    (comment) => comment.actor === actorId && !isInLog(records, comment, actorId),
  );
}

/**
 * Finish the withdrawals in the log that a stop interrupted: remove the followers,
 * the comments and the approvals, then the older log lines of `deletedWithLines`.
 */
export async function finishWithdrawals(
  records: FederationRecords,
  deletedWithLines: readonly string[],
): Promise<void> {
  const { admin, contentDir } = records;
  const deletedAt = new Map(
    admin.listAccountDeletes().map(({ actorId, receivedAt }) => [actorId, Date.parse(receivedAt)]),
  );
  const isBeforeDelete = (actorId: string, at: string): boolean =>
    Date.parse(at) <= (deletedAt.get(actorId) ?? NaN);
  const isAfterDelete = (actorId: string, at: string): boolean =>
    Date.parse(at) > (deletedAt.get(actorId) ?? NaN);

  for (const { username, actorId, followedAt } of admin.listFollowers()) {
    if (isBeforeDelete(actorId, followedAt)) await removeFollower(records, username, actorId);
  }
  await dropComments(records, (comment) => {
    const { actor, kind, edits, origin, migrated, submitted } = comment;
    if (actor === undefined) return false;
    // An imported comment has no log line, so its date decides, and without a date it
    // goes. Any other comment lost its line to the `Delete`, whatever date its author
    // gave it.
    if (deletedAt.has(actor) && !isInLog(records, comment, actor)) {
      if (migrated !== true || !isAfterDelete(actor, submitted)) return true;
    }
    const note = edits ?? origin;
    return (
      (kind === 'reply' || kind === 'mention') &&
      note !== undefined &&
      admin.isTakenBack([note], actor)
    );
  });
  const isRequestUndone = undoneRequests(admin);
  await revokeQuotes(
    contentDir,
    (record) =>
      isBeforeDelete(record.actor, record.authorizedAt) ||
      admin.isTakenBack([record.quote], record.actor) ||
      isRequestUndone(record),
  );
  await removeLinesOfDeleted(records, deletedWithLines);
}

async function dropComments(
  records: FederationRecords,
  goes: (comment: PostComment) => boolean,
): Promise<void> {
  for (const comment of records.admin.listComments({})) {
    if (comment.source === 'activitypub' && goes(comment)) {
      await deleteComment(records, comment.id);
    }
  }
}

/**
 * Whether the log holds the note or activity a comment was made from. For an edit,
 * the note it edits.
 */
function isInLog(
  { admin }: FederationRecords,
  { edits, origin }: PostComment,
  actorId: string,
): boolean {
  const id = edits ?? origin;
  if (id === undefined) return false;
  return (
    admin.getActivity(id, actorId) !== undefined ||
    admin
      .listActivitiesAbout([id])
      .some((row) => row.actorId === actorId && row.activityType === 'Create')
  );
}
