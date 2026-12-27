import { setImmediate } from 'node:timers/promises';

import { commentKeyAt, heldComment } from '../comments/conversation.ts';
import type { ConversationReader } from '../comments/conversation.ts';
import type { CommentNotices, PublishedComment } from '../comments/intake.ts';
import { contentOf, wordsOf } from '../comments/note-words.ts';
import type { NoteWords } from '../comments/note-words.ts';
import { addComments, deleteComment } from '../comments/records.ts';
import type { DeletedPosts } from '../comments/records.ts';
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
  editedAt,
  editedNoteOf,
  guessedName,
  isPublicActivity,
  ownNoteOf,
  quoteFrom,
  replyFrom,
  reviewTargetOf,
  revisedAt,
  uriOf,
} from '../store/inbox-replies.ts';
import type { Quote, Reply } from '../store/inbox-replies.ts';
import { messageOf } from '../util/errors.ts';
import { createSerialQueue } from '../util/queue.ts';
import { absoluteUrl } from '../util/url.ts';
import { dropCommentsOfDeleted, finishWithdrawals } from './deleted-accounts.ts';
import { dropEdits, editKey, rewordUnapproved, setWords } from './note-edits.ts';
import { objectIdsOf, readObjectIds } from './object-ids.ts';
import { readAllQuoteAuthorizations } from './quotes.ts';
import {
  readInboxLog,
  refuseReply,
  removeNote,
  removeRefusedLines,
  reviseNote,
  saysAlready,
  showReplies,
} from './records.ts';
import type { FederationRecords, LoggedActivity } from './records.ts';
import { readRefusedNotes, refuseNote } from './refused-notes.ts';
import type { RefusedNote } from './refused-notes.ts';
import { dropOldestUnmatched } from './unmatched-withdrawals.ts';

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
  /**
   * Hold or announce a reply that was logged, and decide what waited for it. A
   * quote is decided, never announced.
   */
  received(activity: LoggedActivity): Promise<void>;
  /** Decide a quote the site has just approved, when its note is here. */
  quoteApproved(noteId: string): Promise<void>;
  /**
   * Drop the stored comment for an account's note, an imported one too, and the
   * edits of that note.
   */
  deleted(actorId: string, objectId: string): Promise<void>;
  /**
   * Drop the stored comments of an account that deleted itself. Call it after the
   * `Delete` is logged.
   */
  accountDeleted(actorId: string): Promise<void>;
  /**
   * Take the new words of a reply or a quote. When the rule is that every reply
   * waits and the note is shown, the edit waits too and the page keeps its
   * words. An edit that is not addressed to the public takes the note off the
   * site, its log line included. An edit older than the newest one received changes
   * nothing, whether or not the newer one was accepted. One with no date counts.
   */
  edited(actorId: string, json: string): Promise<void>;
  /** Decide the replies that arrived before this document did. */
  documentChanged(document: Document): Promise<void>;
  /**
   * Finish the deletes a stop interrupted, a moderator's and an author's, and
   * drop the comments whose note is not addressed to the public, then decide
   * what is undecided in the background.
   */
  start(): Promise<void>;
  stop(): void;
  settled(): Promise<void>;
}

export interface CreateReplyReviewOptions {
  readonly admin: AdminStore;
  readonly store: DeletedPosts;
  readonly config: Pick<ResolvedConfig, 'baseUrl' | 'contentDir' | 'dataDir'>;
  readonly settings: Pick<SettingsRegistry, 'values'>;
  readonly conversation: Pick<ConversationReader, 'documentOf'>;
  readonly notices: Pick<CommentNotices, 'pending' | 'published'>;
  /** The month files the boot found a refused note in. */
  readonly refusedIn: readonly string[];
  /** The accounts with log lines from before they deleted themselves, as the boot found them. */
  readonly deletedWithLines: readonly string[];
}

export function createReplyReview(options: CreateReplyReviewOptions): ReplyReview {
  const { admin, store, config, settings, conversation, notices } = options;
  const records: FederationRecords = {
    admin,
    contentDir: config.contentDir,
    dataDir: config.dataDir,
  };

  const queue = createSerialQueue();
  let stopped = false;

  /**
   * What the undecided notes answer or quote whose post is not in the index. A
   * start fills it again, because it decides every undecided note.
   */
  const withoutPost = new Set<string>();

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
    return held?.actor === actorId ? held : undefined;
  }

  /**
   * Decide the undecided replies to these objects, then the replies to those,
   * and store the answers together: one write for each post, then one for the
   * log. A site that stops before a write has those replies undecided still.
   *
   * One that cannot be stored stays undecided, and so does all that answers it.
   * The first such failure is thrown once the rest are done.
   *
   * A reply can be visited before the one it answers, so what depends on how
   * that one is decided is read from `placed` once every reply is in it.
   */
  async function settle(targets: Iterable<string>): Promise<void> {
    const reached = new Set(targets);
    const placed = new Map<string, Place>();
    const verdicts = new Map<string, boolean>();
    const decided: DecidedReply[] = [];
    let visited = 0;
    // A set hands its iterator what is added while it runs.
    for (const target of reached) {
      if (stopped) return;
      visited += 1;
      if (visited % TARGETS_BETWEEN_PAUSES === 0) await setImmediate();
      const post = placed.get(target)?.post ?? conversation.documentOf(target);
      if (post === undefined) {
        if (
          isPartOfSite(admin, config.baseUrl, target) &&
          admin.listUndecidedRepliesTo([target]).length > 0
        ) {
          withoutPost.add(target);
        }
        continue;
      }
      const undecided = ownedReplies(admin, admin.listUndecidedRepliesTo([target]));
      if (undecided.length === 0) continue;

      const parent = parentOf(admin, config.baseUrl, target);
      for (const { activity, reply } of undecided) {
        // An older log can have two lines for one note.
        if (placed.has(reply.id)) continue;
        const shows = verdicts.get(reply.actorId) ?? (await showsAtOnce(reply.actorId, reply.id));
        verdicts.set(reply.actorId, shows);
        decided.push({ activity, reply, post, parent, shows });
        placed.set(reply.id, {
          post,
          answers: target,
          ...(shows ? {} : { heldAs: repliesKey(reply.id) }),
        });
        reached.add(reply.id);
      }
    }

    const { failures, failedPosts } = await holdAll(
      decided
        .filter(({ shows }) => !shows)
        .map(({ reply, post, parent }) => ({
          reply,
          comment: commentOf(reply, post, 'reply'),
          inReplyTo: placed.get(reply.inReplyTo)?.heldAs ?? parent,
          about: reply.inReplyTo,
        })),
    );
    const shown = decided.filter(
      ({ reply, shows, post }) =>
        shows && !(failedPosts.has(post.permalink) && isUnderHeld(placed, reply.inReplyTo)),
    );
    await showReplies(
      records,
      shown.map(({ reply }) => reply),
    );
    for (const { activity, reply, post } of shown) {
      if (isNews(activity)) notices.published(commentOf(reply, post, 'reply'));
    }
    if (failures.length > 0) throw failures[0];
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
    const shown: Quote[] = [];
    const waiting: Held[] = [];
    for (const activity of admin.listStandingNotes([...approved.keys()])) {
      const quote = activity.review === 'waiting' ? quoteFrom(activity) : undefined;
      if (quote === undefined || approved.get(quote.id)?.actor !== quote.actorId) continue;
      const held = admin.getComment(repliesKey(quote.id));
      if (held?.origin === quote.id && held.actor === quote.actorId) continue;
      const post = conversation.documentOf(quote.quoted);
      if (post === undefined) {
        withoutPost.add(quote.quoted);
        continue;
      }
      if (await showsAtOnce(quote.actorId, quote.id)) shown.push(quote);
      else
        waiting.push({
          reply: quote,
          comment: commentOf(quote, post, 'mention'),
          inReplyTo: null,
          about: quote.quoted,
        });
    }
    if (stopped) return;
    const { failures } = await holdAll(waiting);
    await showReplies(records, shown);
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

  /** Store these as pending comments, in one write for each post, and tell the moderators. */
  async function holdAll(
    all: readonly Held[],
  ): Promise<{ failures: unknown[]; failedPosts: ReadonlySet<string> }> {
    const byPost = new Map<string, Held[]>();
    for (const one of all) {
      const { permalink } = one.comment;
      const onPost = byPost.get(permalink);
      if (onPost === undefined) byPost.set(permalink, [one]);
      else onPost.push(one);
    }
    const failures: unknown[] = [];
    const failedPosts = new Set<string>();
    for (const [permalink, waiting] of byPost) {
      try {
        for (const { comment } of waiting) {
          const heldFromAnotherAccount = admin.getComment(comment.id);
          if (heldFromAnotherAccount !== undefined) {
            await deleteComment(records, heldFromAnotherAccount.id);
          }
        }
        const stored = await addComments(
          records,
          permalink,
          waiting.map(({ reply, comment, inReplyTo }) => ({
            ...comment,
            status: 'pending',
            addressHash: null,
            inReplyTo,
            notify: false,
            origin: reply.id,
            actor: reply.actorId,
          })),
          store,
        );
        if (stored === undefined) {
          failedPosts.add(permalink);
          for (const { about } of waiting) withoutPost.add(about);
          continue;
        }
        for (const held of stored) notices.pending(held);
      } catch (thrown) {
        failures.push(thrown);
        failedPosts.add(permalink);
      }
    }
    return { failures, failedPosts };
  }

  async function forget(actorId: string, noteId: string): Promise<void> {
    await dropEdits(records, noteId, actorId);
    const held = heldFrom(actorId, noteId);
    if (held !== undefined) await deleteComment(records, held.id);
  }

  async function takeEdit(
    note: Note,
    content: CommentContent,
    updated: string | undefined,
  ): Promise<void> {
    const words = wordsOf(admin, note.id, note.actor);
    if (words === undefined) return;
    if (
      words.html === content.html ||
      (words.comment === undefined && saysAlready(admin, note, content.html))
    ) {
      await dropEdits(records, note.id, note.actor);
      return;
    }
    const refused = readRefusedNotes(config.contentDir);
    if (refused.hasEdit(note.id, note.actor, editKey(note.id, content.html))) return;

    const holds = (await replyRule()) === 'hold';
    if (holds && words.shown) {
      await queueEdit(note, words, content, updated);
      return;
    }
    await dropEdits(records, note.id, note.actor);
    if (words.comment === undefined || !holds) {
      await setWords(records, note, content, updated);
      const reworded = heldFrom(note.actor, note.id);
      if (reworded?.status === 'pending') notices.pending(reworded);
      return;
    }
    const reworded = await rewordUnapproved(records, words.comment.id, content);
    if (reworded?.status === 'pending') notices.pending(reworded);
    if (reworded !== undefined) return;
    const approved = wordsOf(admin, note.id, note.actor);
    if (approved?.shown === true) await queueEdit(note, approved, content, updated);
  }

  /**
   * The date of the newest edit received of a note, from its log line. `NaN` when
   * no line has a date.
   */
  function newestRevision(note: Note): number {
    const dates = admin
      .listActivitiesAbout([note.id])
      .filter(({ actorId, json }) => actorId === note.actor && ownNoteOf(json)?.id === note.id)
      .map((row) => revisedAt(row, admin.now()))
      .filter((at) => !Number.isNaN(at));
    return dates.length === 0 ? NaN : Math.max(...dates);
  }

  /** Whether the site's approval of a quote stands. A reply needs none, and a stored quote had one. */
  function isApproved(note: Note, words: NoteWords): boolean {
    return (
      words.kind === 'reply' ||
      words.comment !== undefined ||
      readAllQuoteAuthorizations(config.contentDir).some(
        ({ quote, actor }) => quote === note.id && actor === note.actor,
      )
    );
  }

  /**
   * Let an edit of a note the rule has shown wait. When the post is not in the
   * index, or the site has not approved the quote, the note is on no page and
   * there is nothing to put beside its new words. The note itself then takes
   * them, and is undecided until the post or the approval is here.
   */
  async function queueEdit(
    note: Note,
    words: NoteWords,
    content: CommentContent,
    updated: string | undefined,
  ): Promise<void> {
    const id = editKey(note.id, content.html);
    if (admin.getComment(id) !== undefined) return;
    const permalink =
      words.comment?.permalink ?? conversation.documentOf(words.about ?? '')?.permalink;
    await dropEdits(records, note.id, note.actor);
    const leaveUndecided = async (postIsHere: boolean): Promise<void> => {
      await reviseNote(records, note, { html: content.html, review: 'waiting', updated });
      if (!postIsHere && words.about !== undefined) withoutPost.add(words.about);
    };
    if (permalink === undefined || !isApproved(note, words)) {
      await leaveUndecided(permalink !== undefined);
      return;
    }
    const stored = await addComments(
      records,
      permalink,
      [
        {
          id,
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
        },
      ],
      store,
    );
    if (stored === undefined) await leaveUndecided(false);
    else for (const edit of stored) notices.pending(edit);
  }

  async function finishDeletes(): Promise<void> {
    const { notes, edits } = readRefusedNotes(config.contentDir);
    for (const { id, actor, edit } of edits) {
      const waiting = edit === undefined ? undefined : admin.getComment(edit);
      if (waiting?.edits === id && waiting.actor === actor) {
        await deleteComment(records, waiting.id);
      }
    }
    if (notes.length === 0) return;
    for (const { id, actor } of notes) {
      const comment = admin.getComment(repliesKey(id));
      if (comment?.origin === id && comment.actor === actor) {
        await deleteComment(records, comment.id);
      }
      await dropEdits(records, id, actor);
    }
    await removeRefusedLines(records, options.refusedIn);
  }

  /**
   * The index holds public notes only, so the log is read only when a comment
   * has no `Create` there.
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
      await settleInBackground(async () => {
        const back = [...withoutPost].filter(
          (about) => conversation.documentOf(about) !== undefined,
        );
        await settle([
          absoluteUrl(document.permalink, baseUrl),
          ...objectIdsOf(readObjectIds(contentDir), postObjectId(document, baseUrl)),
          ...back,
        ]);
        if (back.length === 0) return;
        await settleQuotes(() => true);
        for (const about of back) withoutPost.delete(about);
      });
    },

    async start() {
      stopped = false;
      await queue.run(finishDeletes);
      await queue.run(() => finishWithdrawals(records, options.deletedWithLines));
      // After the withdrawals are finished, because one that names nothing in the
      // log can still take back a stored comment.
      await queue.run(() => dropOldestUnmatched(records));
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

    async accountDeleted(actorId) {
      await queue.run(() => dropCommentsOfDeleted(records, actorId));
    },

    async edited(actorId, json) {
      const note = editedNoteOf(json);
      if (note === undefined) return;
      const own = { id: note.id, actor: actorId };
      const at = editedAt(json, admin.now());
      await queue.run(async () => {
        const newest = newestRevision(own);
        if (at < newest) return;
        if (!isPublicActivity(json)) {
          await removeNote(records, own);
          await forget(actorId, note.id);
        } else if (note.html !== undefined) {
          const updated =
            Number.isNaN(at) || at === newest ? undefined : new Date(at).toISOString();
          await takeEdit(own, contentOf(note.html), updated);
          if (updated !== undefined) await reviseNote(records, own, { updated });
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
  if (comment.edits !== undefined) {
    const { edits, actor, id } = comment;
    await refuseNote(records.contentDir, { id: edits, actor, edit: id });
  }
  await deleteComment(records, comment.id);
  if (refused === undefined) return;
  await dropEdits(records, refused.id, refused.actor);
  await removeRefusedLines(records);
}

function refusedNoteOf({ source, kind, origin, actor }: PostComment): RefusedNote | undefined {
  if (source !== 'activitypub' || origin === undefined) return undefined;
  return kind === 'reply' || kind === 'mention' ? { id: origin, actor } : undefined;
}

/** An account's note. */
interface Note {
  readonly id: string;
  readonly actor: string;
}

/** Where a reply decided by the same settling belongs, for the replies to it. */
interface Place {
  readonly post: Document;
  readonly answers: string;
  /** The id of the comment it is to be stored as, when it is held. */
  readonly heldAs?: string;
}

/** Whether this note, or one it answers, is held by the same settling. */
function isUnderHeld(placed: ReadonlyMap<string, Place>, noteId: string): boolean {
  const passed = new Set<Place>();
  let place = placed.get(noteId);
  while (place !== undefined && !passed.has(place)) {
    if (place.heldAs !== undefined) return true;
    passed.add(place);
    place = placed.get(place.answers);
  }
  return false;
}

interface DecidedReply extends Pick<Place, 'post'> {
  readonly activity: InboxActivity;
  readonly reply: Reply;
  /** What it answers, when that was decided before this settling. */
  readonly parent: string | null;
  readonly shows: boolean;
}

/** A reply or a quote that is to wait, and the comment it waits as. */
interface Held {
  readonly reply: Pick<Reply, 'id' | 'actorId'>;
  readonly comment: PublishedComment;
  readonly inReplyTo: string | null;
  /** What it answers or quotes. */
  readonly about: string;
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

/**
 * Whether a URL is one of this site's, or names a reply or a comment here. Only
 * then can a post that arrives later be what it belongs to: an object id a post
 * brings from another site is looked up when that post arrives.
 */
function isPartOfSite(admin: AdminStore, baseUrl: string, target: string): boolean {
  return (
    new URL(target).origin === new URL(baseUrl).origin || parentOf(admin, baseUrl, target) !== null
  );
}

function isNews(activity: InboxActivity): boolean {
  return activity.fetched !== true;
}
