import { wordsOf } from '../comments/note-words.ts';
import { deleteComment, updateComment } from '../comments/records.ts';
import { repliesKey } from '../content/guids.ts';
import type { CommentContent, PostComment } from '../store/admin-store.ts';
import { reviseNote } from './records.ts';
import type { FederationRecords } from './records.ts';

/**
 * The edits of fediverse replies and quotes that are on a page.
 *
 * An edit that waits for a moderator is a comment of its own, whose `edits` is
 * the note's id, so the queue, its notices and its links carry it as they carry
 * any other comment. The words on the page stay where they are, in the note's
 * stored comment or in its log line, until {@link applyEdit} replaces them.
 */

/** The key of an edit. It names the words, so a link to approve one edit never approves the next. */
export function editKey(noteId: string, html: string): string {
  return repliesKey(`${noteId} ${html}`);
}

/** Replace what a note says, wherever the site keeps it. `updated` goes in its log line. */
export async function setWords(
  records: FederationRecords,
  note: { readonly id: string; readonly actor: string },
  content: CommentContent,
  updated?: string,
): Promise<void> {
  const words = wordsOf(records.admin, note.id, note.actor);
  if (words?.comment !== undefined) await updateComment(records, words.comment.id, { content });
  else if (words !== undefined) await reviseNote(records, note, { html: content.html, updated });
}

/**
 * Replace the words of a stored comment unless a moderator has approved it by
 * now, which is read inside the file's lock. Returns the comment with its new
 * words, or `undefined` when nothing was replaced.
 */
export async function rewordUnapproved(
  records: FederationRecords,
  id: string,
  content: CommentContent,
): Promise<PostComment | undefined> {
  let approved = false;
  const stored = await updateComment(records, id, {
    content: (current) => {
      approved = current.status === 'approved';
      return approved ? current.content : content;
    },
  });
  return approved ? undefined : stored;
}

/**
 * Put an approved edit's words in place of the note's, then drop the edit. A
 * site that stops between the two still has the edit waiting.
 */
export async function applyEdit(records: FederationRecords, edit: PostComment): Promise<void> {
  if (edit.edits !== undefined && edit.actor !== undefined) {
    await setWords(records, { id: edit.edits, actor: edit.actor }, edit.content);
  }
  await deleteComment(records, edit.id);
}

/** Drop one account's edits of a note, waiting or filed as spam. */
export async function dropEdits(
  records: FederationRecords,
  noteId: string,
  actorId: string | undefined,
): Promise<void> {
  for (const edit of records.admin.listEditsOf(noteId)) {
    if (edit.actor === actorId) await deleteComment(records, edit.id);
  }
}
