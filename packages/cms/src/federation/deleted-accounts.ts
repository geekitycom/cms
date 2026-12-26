import { deleteComment } from '../comments/records.ts';
import type { PostComment } from '../store/admin-store.ts';
import { revokeQuotes } from './quotes.ts';
import { removeFollower, removeLinesOfDeleted } from './records.ts';
import type { FederationRecords } from './records.ts';

/**
 * What an account leaves behind when it deletes itself, or deletes one note.
 *
 * The `Delete` in the log is the decision, and it is written first. From then on
 * the log shows nothing the account sent before. The followers, the comments and
 * the quote approvals are files of their own and are changed after it, so a site
 * that stops in between finishes them on its next start.
 *
 * An account can come back under the same id. What it sends from then on is kept,
 * so what goes is what is older than the `Delete`.
 */

/** Drop the stored comments of an account that deleted itself, its waiting edits among them. */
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
 * Finish what a stop left of the deletes in the log: the followers, the comments,
 * the approvals, and then the lines of the accounts the rebuild found some for.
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

  for (const { username, actorId, followedAt } of admin.listFollowers()) {
    if (isBeforeDelete(actorId, followedAt)) await removeFollower(records, username, actorId);
  }
  await dropComments(records, (comment) => {
    const { actor, kind, edits, origin } = comment;
    if (actor === undefined) return false;
    if (deletedAt.has(actor) && !isInLog(records, comment, actor)) return true;
    const note = edits ?? origin;
    return (
      (kind === 'reply' || kind === 'mention') &&
      note !== undefined &&
      admin.isTakenBack([note], actor)
    );
  });
  await revokeQuotes(
    contentDir,
    ({ actor, authorizedAt, quote, request }) =>
      isBeforeDelete(actor, authorizedAt) || admin.isTakenBack([quote, request], actor),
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

/** Whether the log holds what a comment stands for, or what it is an edit of. */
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
