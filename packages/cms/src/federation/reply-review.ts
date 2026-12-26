import { setImmediate } from 'node:timers/promises';

import { commentKeyAt, heldComment } from '../comments/conversation.ts';
import type { ConversationReader } from '../comments/conversation.ts';
import type { CommentNotices, PublishedComment } from '../comments/intake.ts';
import { contentOf, wordsOf } from '../comments/note-words.ts';
import { addComment, deleteComment } from '../comments/records.ts';
import type { ResolvedConfig } from '../config.ts';
import { isWebUrl } from '../content/enclosure.ts';
import type { Document } from '../content/document.ts';
import { postObjectId, repliesKey } from '../content/guids.ts';
import type { FediverseReplyRule } from '../site/fediverse-replies.ts';
import { SITE } from '../site/namespace.ts';
import type { SettingsRegistry } from '../settings/types.ts';
import type {
  AdminStore,
  CommentAuthor,
  CommentContent,
  InboxActivity,
  NewInboxActivity,
  PostComment,
  ReviewMark,
} from '../store/admin-store.ts';
import { ownerOf, ownersOf } from '../store/id-owners.ts';
import {
  editedNoteOf,
  guessedName,
  isPublicActivity,
  ownNoteOf,
  quoteFrom,
  replyFrom,
  reviewTargetOf,
  uriOf,
} from '../store/inbox-replies.ts';
import type { Quote, Reply } from '../store/inbox-replies.ts';
import { messageOf } from '../util/errors.ts';
import { createSerialQueue } from '../util/queue.ts';
import { absoluteUrl } from '../util/url.ts';
import { dropEdits, editKey, setWords } from './note-edits.ts';
import { objectIdsOf, readObjectIds } from './object-ids.ts';
import { readAllQuoteAuthorizations } from './quotes.ts';
import {
  readInboxLog,
  refuseReply,
  removeNote,
  removeRefusedLines,
  showReplies,
} from './records.ts';
import type { FederationRecords, LoggedActivity } from './records.ts';
import { readRefusedNotes } from './refused-notes.ts';
import type { RefusedNote } from './refused-notes.ts';

/**
 * Whether a fediverse reply or quote shows at once or waits for a moderator.
 *
 * The inbox log keeps the answer beside each reply. A reply the rule holds, and
 * one that answers something the site does not know yet, is logged as waiting,
 * and nothing shows a waiting reply from the log. One that can be placed is
 * then stored as a pending comment, and from there on the comment's status is
 * what every reader goes by.
 *
 * A waiting reply with no comment is undecided. It is decided when what it
 * answers arrives, and on every start, so a site that stopped between the two
 * writes finishes the second.
 *
 * A quote goes the same way, with one more condition: it is stored or shown
 * only while the site's approval of it stands, so it is decided when the
 * approval and the note are both here.
 */
export interface ReplyReview {
  /** What to log a new reply or quote as. */
  readonly decide: (reply: NewInboxActivity) => Promise<ReviewMark>;
  /** Hold or announce a reply or quote that was logged, and decide what waited for it. */
  received(activity: LoggedActivity): Promise<void>;
  /** Decide a quote the site has just approved, when its note is here. */
  quoteApproved(noteId: string): Promise<void>;
  deleted(actorId: string, objectId: string): Promise<void>;
  /**
   * Take the new words of a reply or a quote. When the rule is that every reply
   * waits and the note is shown, the edit waits too and the page keeps its
   * words. An edit that is not addressed to the public takes the note off the
   * site, its log line included.
   */
  edited(actorId: string, json: string): Promise<void>;
  /** Decide the replies that arrived before this document did. */
  documentChanged(document: Document): Promise<void>;
  /**
   * Finish the deletes a stop interrupted and drop the comments an earlier
   * version made from private notes, then decide what is undecided in the
   * background.
   */
  start(): Promise<void>;
  stop(): void;
  settled(): Promise<void>;
}

export interface CreateReplyReviewOptions {
  readonly admin: AdminStore;
  readonly config: Pick<ResolvedConfig, 'baseUrl' | 'contentDir' | 'dataDir'>;
  readonly settings: Pick<SettingsRegistry, 'values'>;
  readonly conversation: Pick<ConversationReader, 'documentOf'>;
  readonly notices: Pick<CommentNotices, 'pending' | 'published'>;
}

export function createReplyReview(options: CreateReplyReviewOptions): ReplyReview {
  const { admin, config, settings, conversation, notices } = options;
  const records: FederationRecords = {
    admin,
    contentDir: config.contentDir,
    dataDir: config.dataDir,
  };

  const queue = createSerialQueue();
  let stopped = false;

  function hasShownReply(actorId: string, except: string): boolean {
    const answered = new Map<string, boolean>();
    const answersPost = (target: string): boolean => {
      const known = answered.get(target) ?? conversation.documentOf(target) !== undefined;
      answered.set(target, known);
      return known;
    };
    const unmarked: InboxActivity[] = [];
    for (const row of admin.listShownRepliesBy(actorId)) {
      if (row.objectId === except || row.inReplyTo === null) continue;
      if (!answersPost(row.inReplyTo)) continue;
      if (row.review === 'shown') return true;
      unmarked.push(row);
    }
    return ownedReplies(admin, unmarked).length > 0;
  }

  async function replyRule(): Promise<FediverseReplyRule> {
    return (await settings.values(SITE)).fediverse_replies;
  }

  async function showsAtOnce(actorId: string, noteId: string): Promise<boolean> {
    switch (await replyRule()) {
      case 'show':
        return true;
      case 'hold':
        return false;
      case 'known':
        return (
          admin.listFollowers().some((follower) => follower.actorId === actorId) ||
          admin.hasApprovedActor(actorId) ||
          hasShownReply(actorId, noteId)
        );
    }
  }

  function heldFrom(actorId: string, noteId: string): PostComment | undefined {
    const held = heldComment(admin, noteId);
    return held !== undefined && held.migrated !== true && held.actor === actorId
      ? held
      : undefined;
  }

  /**
   * Decide the undecided replies to these objects, then the replies to those.
   * One that cannot be stored stays undecided, and the first such failure is
   * thrown once the rest are done.
   */
  async function settle(targets: Iterable<string>): Promise<void> {
    const reached = new Set(targets);
    const failures: unknown[] = [];
    let visited = 0;
    // A set hands its iterator what is added while it runs.
    for (const target of reached) {
      if (stopped) return;
      visited += 1;
      if (visited % TARGETS_BETWEEN_PAUSES === 0) await setImmediate();
      for (const reply of await settleRepliesTo(target, failures)) reached.add(reply.id);
    }
    if (failures.length > 0) throw failures[0];
  }

  /** Decide the undecided replies to one object. Returns the ones it decided. */
  async function settleRepliesTo(target: string, failures: unknown[]): Promise<Reply[]> {
    const post = conversation.documentOf(target);
    if (post === undefined) return [];
    const undecided = ownedReplies(admin, admin.listUndecidedRepliesTo([target]));
    if (undecided.length === 0) return [];

    const parent = parentOf(admin, config.baseUrl, target);
    const verdicts = new Map<string, boolean>();
    const shown: typeof undecided = [];
    const decided: Reply[] = [];
    for (const one of undecided) {
      const { reply } = one;
      const shows = verdicts.get(reply.actorId) ?? (await showsAtOnce(reply.actorId, reply.id));
      verdicts.set(reply.actorId, shows);
      if (shows) {
        shown.push(one);
        continue;
      }
      try {
        await hold(reply, commentOf(reply, post, 'reply'), parent);
        decided.push(reply);
      } catch (thrown) {
        failures.push(thrown);
      }
    }

    await showReplies(
      records,
      shown.map(({ reply }) => reply),
    );
    for (const { activity, reply } of shown) {
      if (isNews(activity)) notices.published(commentOf(reply, post, 'reply'));
      decided.push(reply);
    }
    return decided;
  }

  /**
   * Decide the quotes among these notes that are approved, wait and have no
   * comment. The Quotes notice went out with the approval, so one that shows is
   * not announced again.
   */
  async function settleQuotes(wanted: (noteId: string) => boolean): Promise<void> {
    const approved = new Map(
      readAllQuoteAuthorizations(config.contentDir)
        .filter(({ quote }) => wanted(quote))
        .map((approval) => [approval.quote, approval]),
    );
    const failures: unknown[] = [];
    for (const activity of activitiesAbout(admin, [...approved.keys()])) {
      if (stopped) return;
      const quote = activity.review === 'waiting' ? quoteFrom(activity) : undefined;
      if (quote === undefined || approved.get(quote.id)?.actor !== quote.actorId) continue;
      const held = admin.getComment(repliesKey(quote.id));
      if (held?.origin === quote.id && held.actor === quote.actorId) continue;
      const post = conversation.documentOf(quote.quoted);
      if (post === undefined) continue;
      if (await showsAtOnce(quote.actorId, quote.id)) {
        await showReplies(records, [quote]);
        continue;
      }
      try {
        await hold(quote, commentOf(quote, post, 'mention'), null);
      } catch (thrown) {
        failures.push(thrown);
      }
    }
    if (failures.length > 0) throw failures[0];
  }

  function commentOf(
    reply: Reply | Quote,
    post: Document,
    kind: 'reply' | 'mention',
  ): PublishedComment {
    return {
      id: repliesKey(reply.id),
      permalink: post.permalink,
      source: 'activitypub',
      kind,
      author: authorOf(admin, reply.actorId),
      content: contentOf(reply.html),
      submitted: reply.published.toISOString(),
      url: isWebUrl(reply.url) ? reply.url : null,
    };
  }

  async function hold(
    reply: Pick<Reply, 'id' | 'actorId'>,
    comment: PublishedComment,
    inReplyTo: string | null,
  ): Promise<void> {
    const heldFromAnotherAccount = admin.getComment(comment.id);
    if (heldFromAnotherAccount !== undefined) {
      await deleteComment(records, heldFromAnotherAccount.id);
    }
    const held = await addComment(records, {
      ...comment,
      status: 'pending',
      addressHash: null,
      inReplyTo,
      notify: false,
      origin: reply.id,
      actor: reply.actorId,
    });
    notices.pending(held);
  }

  async function forget(actorId: string, noteId: string): Promise<void> {
    await dropEdits(records, noteId, actorId);
    const held = heldFrom(actorId, noteId);
    if (held !== undefined) await deleteComment(records, held.id);
  }

  async function takeEdit(
    note: { readonly id: string; readonly actor: string },
    content: CommentContent,
  ): Promise<void> {
    const words = wordsOf(admin, note.id, note.actor);
    if (words === undefined) return;
    const id = editKey(note.id, content.html);
    const permalink =
      words.comment?.permalink ?? conversation.documentOf(words.about ?? '')?.permalink;
    const changes = words.html !== content.html;
    const waits = changes && words.shown && (await replyRule()) === 'hold';
    if (waits && admin.getComment(id) !== undefined) return;

    await dropEdits(records, note.id, note.actor);
    if (!changes) return;
    if (!waits || permalink === undefined) {
      await setWords(records, note, content);
      return;
    }
    const edit = await addComment(records, {
      id,
      permalink,
      source: 'activitypub',
      kind: words.kind,
      status: 'pending',
      author: authorOf(admin, note.actor),
      content,
      submitted: admin.now().toISOString(),
      addressHash: null,
      inReplyTo: null,
      url: null,
      notify: false,
      actor: note.actor,
      edits: note.id,
    });
    notices.pending(edit);
  }

  async function finishDeletes(): Promise<void> {
    const { notes } = readRefusedNotes(config.contentDir);
    if (notes.length === 0) return;
    for (const { id, actor } of notes) {
      const comment = admin.getComment(repliesKey(id));
      if (comment?.origin === id && comment.actor === actor) {
        await deleteComment(records, comment.id);
      }
      await dropEdits(records, id, actor);
    }
    await removeRefusedLines(records);
  }

  /**
   * The log is read only when a comment has no `Create` in the index, which
   * holds public ones, so a site without such a comment pays nothing.
   */
  async function dropPrivateComments(): Promise<void> {
    const held = new Map(
      admin
        .listComments({})
        .filter(({ source, migrated }) => source === 'activitypub' && migrated !== true)
        .flatMap((comment) =>
          comment.origin === undefined ? [] : [[comment.origin, comment] as const],
        ),
    );
    for (const row of activitiesAbout(admin, [...held.keys()])) {
      const note = ownNoteOf(row.json);
      if (note !== undefined) held.delete(note.id);
    }
    if (held.size === 0) return;
    for (const { json } of readInboxLog(config.contentDir)) {
      const note = ownNoteOf(json);
      const comment = note === undefined ? undefined : held.get(note.id);
      if (note === undefined || comment === undefined || isPublicActivity(json)) continue;
      if (uriOf(note.object['attributedTo']) !== comment.actor) continue;
      held.delete(note.id);
      await deleteComment(records, comment.id);
    }
  }

  async function settleInBackground(work: () => Promise<void>): Promise<void> {
    try {
      await queue.run(work);
    } catch (thrown) {
      console.warn(`A fediverse reply could not be held for review: ${messageOf(thrown)}`);
    }
  }

  return {
    async decide(row) {
      const note = ownNoteOf(row.json);
      const target = reviewTargetOf(row.json);
      if (note === undefined || target === null) return 'waiting';
      if (conversation.documentOf(target) === undefined) return 'waiting';
      if (heldComment(admin, note.id) !== undefined) return 'waiting';
      const owner = ownerOf(admin, note.id);
      if (owner !== undefined && owner !== row.actorId) return 'waiting';
      return (await showsAtOnce(row.actorId, note.id)) ? 'shown' : 'waiting';
    },

    async received(activity) {
      const reply = replyFrom(activity);
      if (reply === undefined) {
        const quote = quoteFrom(activity);
        if (quote !== undefined) await queue.run(() => settleQuotes((id) => id === quote.id));
        return;
      }
      if (activity.review === 'shown' && !activity.repeat && isNews(activity)) {
        const post = conversation.documentOf(reply.inReplyTo);
        if (post !== undefined) notices.published(commentOf(reply, post, 'reply'));
      }
      await queue.run(() => settle([reply.inReplyTo, reply.id]));
    },

    async quoteApproved(noteId) {
      await queue.run(() => settleQuotes((id) => id === noteId));
    },

    async documentChanged(document) {
      const { baseUrl, contentDir } = config;
      await settleInBackground(() =>
        settle([
          absoluteUrl(document.permalink, baseUrl),
          ...objectIdsOf(readObjectIds(contentDir), postObjectId(document, baseUrl)),
        ]),
      );
    },

    async start() {
      stopped = false;
      await queue.run(finishDeletes);
      await queue.run(dropPrivateComments);
      void settleInBackground(() => settle(admin.listUndecidedTargets()));
      void settleInBackground(() => settleQuotes(() => true));
    },

    stop() {
      stopped = true;
    },

    settled: () => queue.settled(),

    async deleted(actorId, objectId) {
      await queue.run(async () => {
        await forget(actorId, objectId);
      });
    },

    async edited(actorId, json) {
      const note = editedNoteOf(json);
      if (note === undefined) return;
      await queue.run(async () => {
        if (!isPublicActivity(json)) {
          await removeNote(records, { id: note.id, actor: actorId });
          await forget(actorId, note.id);
        } else if (note.html !== undefined) {
          await takeEdit({ id: note.id, actor: actorId }, contentOf(note.html));
        }
      });
    },
  };
}

/**
 * Delete a comment for a moderator. When it stands for a fediverse note, the
 * site records that the note is refused, so no delivery and no sweep brings it
 * back. That record is the decision and comes first: a site that stops before
 * the rest finishes it on its next start.
 *
 * Deleting an edit that waits refuses the edit alone. The note keeps its words.
 */
export async function deleteModerated(
  records: FederationRecords,
  comment: PostComment,
): Promise<void> {
  const refused = refusedNoteOf(comment);
  if (refused !== undefined) await refuseReply(records, refused);
  await deleteComment(records, comment.id);
  if (refused === undefined) return;
  await dropEdits(records, refused.id, refused.actor);
  await removeRefusedLines(records);
}

function refusedNoteOf({ source, kind, origin, actor }: PostComment): RefusedNote | undefined {
  if (source !== 'activitypub' || origin === undefined) return undefined;
  return kind === 'reply' || kind === 'mention' ? { id: origin, actor } : undefined;
}

/** How many objects are looked up before other work gets a turn. */
const TARGETS_BETWEEN_PAUSES = 100;

/** How many notes one read of the index names, below SQLite's limit on parameters. */
const NOTES_PAGE = 5000;

/** Every row about these notes, once each and in the order they arrived. */
function activitiesAbout(admin: AdminStore, noteIds: readonly string[]): InboxActivity[] {
  const found = new Map<number, InboxActivity>();
  for (let at = 0; at < noteIds.length; at += NOTES_PAGE) {
    for (const row of admin.listActivitiesAbout(noteIds.slice(at, at + NOTES_PAGE))) {
      found.set(row.id, row);
    }
  }
  return [...found.values()].sort((left, right) => left.id - right.id);
}

/** The rows whose sender owns the note, each with the reply it is. */
function ownedReplies(
  admin: AdminStore,
  rows: readonly InboxActivity[],
): { activity: InboxActivity; reply: Reply }[] {
  const replies = rows.flatMap((activity) => {
    const reply = replyFrom(activity);
    return reply === undefined ? [] : [{ activity, reply }];
  });
  const owners = ownersOf(
    activitiesAbout(
      admin,
      replies.map(({ reply }) => reply.id),
    ),
  );
  return replies.filter(({ reply }) => owners.get(reply.id) === reply.actorId);
}

function authorOf(admin: AdminStore, actorId: string): CommentAuthor {
  const profile =
    admin.listFollowers().find((follower) => follower.actorId === actorId) ??
    admin.getActorProfile(actorId);
  const url = profile?.url ?? actorId;
  return {
    name: profile?.name ?? profile?.handle ?? guessedName(actorId),
    url: isWebUrl(url) ? url : null,
    email: null,
    avatar: profile?.iconUrl ?? null,
  };
}

function parentOf(admin: AdminStore, baseUrl: string, target: Reply['inReplyTo']): string | null {
  const held = heldComment(admin, target) ?? admin.listCommentsAt(target)[0];
  if (held !== undefined) return held.id;

  const named = new URL(target);
  if (named.origin === new URL(baseUrl).origin) {
    const key = commentKeyAt(named.pathname);
    return key !== undefined && admin.getComment(key) !== undefined ? key : null;
  }

  const logged = admin
    .listActivitiesAbout([target])
    .some((activity) => replyFrom(activity)?.id === target);
  return logged ? target : null;
}

function isNews(activity: InboxActivity): boolean {
  return activity.fetched !== true;
}
