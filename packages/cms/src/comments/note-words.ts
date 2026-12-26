import { repliesKey } from '../content/guids.ts';
import { sanitizeCommentHtml } from '../content/sanitize.ts';
import { htmlToText } from '../content/search.ts';
import type {
  AdminStore,
  CommentContent,
  InboxActivity,
  PostComment,
} from '../store/admin-store.ts';
import { ownerOf } from '../store/id-owners.ts';
import { quoteFrom, replyFrom } from '../store/inbox-replies.ts';

/** A note on a page or in the queue, and what it says there. */
export interface NoteWords {
  readonly kind: 'reply' | 'mention';
  readonly html: string;
  /** Whether a reader can see it. */
  readonly shown: boolean;
  /** Its stored comment. Absent for one shown from the log alone. */
  readonly comment?: PostComment;
  /** The object it answers or quotes. Absent when it has a stored comment. */
  readonly about?: string;
}

/**
 * What an account's note says here now. `undefined` when it is not here, when
 * its author took it back, or when a migrated comment stands for it.
 */
export function wordsOf(admin: AdminStore, noteId: string, actorId: string): NoteWords | undefined {
  const comment = admin.getComment(repliesKey(noteId));
  if (comment?.origin === noteId && comment.migrated === true) return undefined;
  if (comment?.origin === noteId && comment.actor === actorId) {
    return {
      kind: comment.kind === 'mention' ? 'mention' : 'reply',
      html: comment.content.html,
      shown: comment.status === 'approved',
      comment,
    };
  }
  if (ownerOf(admin, noteId) !== actorId) return undefined;
  for (const row of admin.listStandingNotes([noteId])) {
    const said = row.actorId === actorId ? saidIn(row) : undefined;
    if (said?.id === noteId) return { ...said, shown: row.review !== 'waiting' };
  }
  return undefined;
}

function saidIn(row: InboxActivity): (Omit<NoteWords, 'shown'> & { id: string }) | undefined {
  const reply = replyFrom(row);
  if (reply !== undefined) {
    return { id: reply.id, kind: 'reply', html: cleaned(reply.html), about: reply.inReplyTo };
  }
  const quote = quoteFrom(row);
  return quote === undefined
    ? undefined
    : { id: quote.id, kind: 'mention', html: cleaned(quote.html), about: quote.quoted };
}

function cleaned(html: string): string {
  return contentOf(html).html;
}

/** Another server's words as a stored comment keeps them. */
export function contentOf(html: string): CommentContent {
  const clean = sanitizeCommentHtml(html);
  return { markdown: htmlToText(clean), html: clean };
}

/** What the page says of the note a waiting edit is of, or `undefined` for any other comment. */
export function wordsUnderEdit(
  admin: AdminStore,
  comment: Pick<PostComment, 'edits' | 'actor'>,
): string | undefined {
  if (comment.edits === undefined || comment.actor === undefined) return undefined;
  return wordsOf(admin, comment.edits, comment.actor)?.html;
}
