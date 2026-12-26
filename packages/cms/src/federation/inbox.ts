import { randomUUID } from 'node:crypto';

import type {
  Context,
  DocumentLoader,
  InboxContext,
  SenderKeyPair,
  UnverifiedActivityReason,
} from '@fedify/fedify';
import {
  Accept,
  Activity,
  Announce,
  Create,
  Delete,
  Follow,
  Like,
  QuoteRequest,
  Reject,
  Undo,
  Update,
} from '@fedify/vocab';
import type { Actor } from '@fedify/vocab';

import type { InboxActivity, NewFollower } from '../store/admin-store.ts';
import { holdOutbound } from '../dev-mode.ts';
import { listUsers, primaryUser } from '../site/users.ts';
import type { User } from '../site/users.ts';
import { actorId, senderKeyPairs, userByUsername } from './actor.ts';
import {
  noticeFollower,
  noticeQuote,
  noticeReaction,
  withdrawQuotes,
  withdrawUndone,
} from './activity-notices.ts';
import { articleObjectId, documentAuthor, postByObjectId } from './article.ts';
import { NOTICE_RETENTION_MS } from '../notifications/notice-log.ts';
import { postLabel } from '../content/post-type.ts';
import { absoluteUrl } from '../util/url.ts';
import { isFederatedDocument } from '../content/served.ts';
import type { FederationContextData } from './federation.ts';
import { concernsSite, knowsAccount } from './inbox-scope.ts';
import { authorizeQuote, quoteAuthorization, revokeQuotes } from './quotes.ts';
import { profileFrom, senderOf } from './profiles.ts';
import {
  addFollower,
  appendInboxActivity,
  logAccountDelete,
  removeFollower,
  removeLinesOfDeleted,
} from './records.ts';
import type { FederationRecords, LoggedActivity } from './records.ts';
import { acceptRelay, rejectRelay } from './relays.ts';
import { dropOldestUnmatched } from './unmatched-withdrawals.ts';
import { dropOldestUnplaced } from './unplaced-replies.ts';

/** What an inbox handler is handed: a Fedify context over the CMS's stores. */
export type SiteInboxContext = InboxContext<FederationContextData>;

/**
 * Handle a `Follow`: store the follower under the user it named, and reply
 * `Accept` as that user.
 *
 * A `Follow` that its sender has undone adds nobody and gets no answer, whichever
 * of the two arrived first.
 *
 * A `Follow` of anything but one of this site's users is ignored rather than
 * refused — a peer that asked to follow a post has not done anything wrong, it
 * has merely addressed something that does not accept followers. The reply
 * goes to the follower's own inbox rather than through the followers
 * collection, because at this moment the follow is not yet a fact for anybody
 * but us.
 *
 * Following twice is a no-op beyond refreshing the stored profile: the store
 * is keyed by the pair (user, actor) and keeps the original follow time, so a
 * redelivered or repeated `Follow` cannot turn one follower into two. One
 * actor may follow two of this site's users, and that is two rows.
 */
export async function handleFollow(context: SiteInboxContext, follow: Follow): Promise<void> {
  const followed = followedUser(context, follow.objectId);
  const logged = await logActivity(context, follow, followed?.username);
  if (logged === undefined || follow.id === null || followed === undefined) return;
  const followId = follow.id.href;

  const actor = await senderOf(follow, dereference(context));
  if (actor === undefined) return;
  const follower = await followerFrom(actor, dereference(context));
  if (follower === undefined) return;

  const { admin } = context.data;
  const already = admin.getFollower(followed.username, follower.actorId);
  const added = await addFollower(recordsOf(context), followed.username, follower, () =>
    admin.listStandingFollows(follower.actorId).some((one) => one.activityId === followId),
  );
  if (added === undefined) return;
  if (already === undefined) await noticeFollower(context, followId, followed, follower);

  await reply(
    context,
    await senderKeyPairs(context, followed),
    actor,
    new Accept({
      // A fresh id every time: an actor may follow, unfollow and follow again,
      // and those are three activities rather than one repeated.
      id: new URL(`#accept/${randomUUID()}`, actorId(context, followed)),
      // The user's own id rather than the URL the `Follow` happened to name.
      // They are the same thing for almost everybody, but a user with a stored
      // actor id may be followed at either of two URLs, and the `Accept` has to
      // come from the one their actor document publishes — it is what a peer
      // matches against the account it is waiting to hear about, and the owner
      // of the key that signed the reply.
      actor: actorId(context, followed),
      object: follow,
    }),
  );
}

/**
 * The user that a `Follow` of this object follows, or `undefined` when it names
 * none.
 *
 * `parseUri` is what decides whether the object is one of this site's actors:
 * comparing strings would have to know how Fedify spells an actor's URL, and
 * this asks Fedify instead. The identifier it answers with is the username,
 * and a username nobody has is not a follow of anybody.
 *
 * A stored actor id is the other way in, and the commoner one for a migrated
 * site: it is the `id` the actor document publishes, so it is what a peer that
 * just read the document names, and Fedify's router cannot parse it because it
 * is not a path Fedify dispatches. Matched on the whole URL, as it is
 * everywhere else.
 */
function followedUser(context: SiteInboxContext, object: URL | null): User | undefined {
  if (object === null) return undefined;

  const parsed = context.parseUri(object);
  if (parsed?.type === 'actor') {
    return userByUsername(context.data.config.dataDir, parsed.identifier);
  }

  const wanted = object.href;
  return listUsers(context.data.config.dataDir).find((user) => user.actorId === wanted);
}

/**
 * Handle an `Undo`: an undone `Follow` removes the follower, and an undone
 * `QuoteRequest` withdraws the quote approval it was given.
 *
 * Only the actor that sent the `Follow` may undo it. Without that check any
 * signed actor could unfollow the site on somebody else's behalf, since the
 * activity carrying the instruction is signed by its sender and says nothing
 * about who the follow belonged to.
 *
 * An `Undo` that arrives before the activity it names changes only the log.
 * `appendInboxActivity` then drops that activity when it arrives.
 *
 * The same `Undo` can be handled more than once. When the log does not have the
 * `Follow` it embeds, the first ends whichever follow of that user stands. A later
 * one leaves a follow that is newer than the first.
 */
export async function handleUndo(context: SiteInboxContext, undo: Undo): Promise<void> {
  const undoer = undo.actorId?.href;
  const undone = undo.objectId?.href;
  const followed = await undoneFollow(context, undo);
  const logged = await logActivity(context, undo, followed?.username);
  if (undoer === undefined) return;

  if (followed !== undefined) {
    const { admin } = context.data;
    // An `Undo` can arrive after a newer `Follow` of the same user. The follower
    // then stays.
    const followsAgain = (): boolean => {
      const follow = undone === undefined ? undefined : admin.getActivity(undone, undoer);
      const before = follow ?? (logged?.repeat === true ? logged : undefined);
      if (before === undefined) return false;
      return admin
        .listStandingFollows(undoer)
        .some(
          (one) =>
            one.id > before.id && userFollowedIn(context, one)?.username === followed.username,
        );
    };
    await removeFollower(recordsOf(context), followed.username, undoer, followsAgain);
  }

  if (undone === undefined) return;
  await withdrawUndone(context, undoer, undone);
  // A withdrawn QuoteRequest takes its approval with it. Matched on the ids
  // alone, so an Undo naming the request by a URL nobody can fetch still counts.
  const revoked = await revokeQuotes(
    context.data.config.contentDir,
    (record) => record.request === undone && record.actor === undoer,
  );
  await withdrawQuotes(context, revoked);
  for (const { actor, quote } of revoked) await context.data.replies?.deleted(actor, quote);
  await dropOldestUnmatched(recordsOf(context));
}

/**
 * The user an undone `Follow` named. `undefined` when the `Undo` is of anything
 * else, of another account's `Follow`, or of a `Follow` of nobody here.
 *
 * An `Undo` may embed the `Follow` or name it by id. An id is looked up in the log,
 * and fetched from the sender's server only when the log does not have it.
 */
async function undoneFollow(context: SiteInboxContext, undo: Undo): Promise<User | undefined> {
  const { actorId: undoer, objectId: undone } = undo;
  if (undoer === null) return undefined;
  const logged =
    undone === null ? undefined : context.data.admin.getActivity(undone.href, undoer.href);
  const object = await undo.getObject({
    ...dereference(context),
    ...(logged === undefined ? {} : { documentLoader: notAsked }),
    suppressError: true,
  });
  const named =
    object instanceof Follow && object.actorId?.href === undoer.href
      ? followedUser(context, object.objectId)
      : undefined;
  return named ?? (logged === undefined ? undefined : userFollowedIn(context, logged));
}

function notAsked(url: string): Promise<never> {
  return Promise.reject(new Error(`${url} is in the log.`));
}

function userFollowedIn(
  context: SiteInboxContext,
  { activityType, objectId }: InboxActivity,
): User | undefined {
  if (activityType !== 'Follow' || objectId === null) return undefined;
  return followedUser(context, new URL(objectId));
}

/**
 * Handle a `Delete` of a note or of the sender's own account.
 *
 * The logged `Delete` of a note is what takes the note off a page. The note's
 * stored comment, the edits of it and the approval of its quote are removed after
 * that. An instance announces a deleted account with a `Delete` whose object is its
 * own actor, which {@link withdrawAccount} handles.
 */
export async function handleDelete(context: SiteInboxContext, activity: Delete): Promise<void> {
  const actor = activity.actorId;
  const object = activity.objectId;
  if (actor !== null && actor.href === object?.href) {
    await withdrawAccount(context, actor.href, activity.id?.href ?? null, context.recipient);
    return;
  }

  await logActivity(context, activity);
  if (actor === null || object === null) return;
  await context.data.replies?.deleted(actor.href, object.href);
  const revoked = await revokeQuotes(
    context.data.config.contentDir,
    (record) => record.quote === object.href && record.actor === actor.href,
  );
  await withdrawQuotes(context, revoked);
  await dropOldestUnmatched(recordsOf(context));
}

/**
 * Whether an unverifiable delivery is the `Delete` of an account that is gone. The
 * account is then withdrawn here, as it is for a verified one.
 *
 * The key went with the account, so no signature on it can be checked. The
 * proof is the 410 Gone its own server answered for the key, which has to be
 * the actor's own document; no third party can make a live account's server
 * say that. It proves nothing else the activity says, so the activity's id is not
 * kept.
 */
export async function acceptGoneActorDelete(
  context: Context<FederationContextData>,
  activity: Activity,
  reason: UnverifiedActivityReason,
): Promise<boolean> {
  if (!(activity instanceof Delete)) return false;
  if (reason.type !== 'keyFetchError' || !('status' in reason.result)) return false;
  if (reason.result.status !== 410) return false;
  const actor = activity.actorId;
  if (actor === null || activity.objectId?.href !== actor.href) return false;
  const keyDocument = new URL(reason.keyId);
  keyDocument.hash = '';
  if (keyDocument.href !== actor.href) return false;

  await withdrawAccount(context, actor.href, null, null);
  return true;
}

/**
 * Take everything a deleted account sent off the site: its follows of any user
 * here, likes, boosts, replies, quotes, stored comments and quote approvals.
 *
 * The log is written first. A site that stops after that finishes the rest on its
 * next start. Nothing is logged for an account the site does not know.
 */
async function withdrawAccount(
  context: Context<FederationContextData>,
  actorId: string,
  activityId: string | null,
  recipient: string | null,
): Promise<void> {
  if (!knowsAccount(context.data, actorId)) return;
  const records = recordsOf(context);
  const { earlier, repeat } = await logAccountDelete(records, { actorId, activityId }, recipient);

  const follows = context.data.admin.listFollowers().filter((one) => one.actorId === actorId);
  for (const { username } of follows) await removeFollower(records, username, actorId);
  const oldestNotice = context.data.config.now().getTime() - NOTICE_RETENTION_MS;
  for (const { activityId: sent, receivedAt } of earlier) {
    if (sent === null || Date.parse(receivedAt) < oldestNotice) continue;
    await withdrawUndone(context, actorId, sent);
  }

  if (!repeat) await removeLinesOfDeleted(records, [actorId], earlier);
  await context.data.replies?.accountDeleted(actorId);
  const revoked = await revokeQuotes(
    context.data.config.contentDir,
    (record) => record.actor === actorId,
  );
  await withdrawQuotes(context, revoked);
}

/**
 * Handle a `QuoteRequest` (FEP-044f): approve a quote of a post this site
 * federates, and refuse anything else.
 *
 * Every federated post is public and advertises `canQuote` for anybody (see
 * `postObject`), so approval is automatic and the one rule is whether the
 * quoted object is such a post. The quote has to live on the requester's own
 * server too, as Mastodon insists of any activity: otherwise anybody could
 * obtain a stamp for somebody else's post. An approval is stored, then sent
 * as the `result` of an `Accept`; a refusal is a `Reject` and stores nothing.
 * Either way the answer comes from the post's author and goes to the requester. A
 * request gets no answer when it was undone, or its quote deleted, first.
 */
export async function handleQuoteRequest(
  context: SiteInboxContext,
  request: QuoteRequest,
): Promise<void> {
  const { admin, config, store } = context.data;
  const post =
    request.objectId === null ? undefined : postByObjectId(store, request.objectId.href, config);
  const author =
    post === undefined
      ? (userByUsername(config.dataDir, context.recipient ?? '') ?? primaryUser(config.dataDir))
      : documentAuthor(context, post);
  const logged = await logActivity(context, request, author?.username);
  if (logged === undefined || request.id === null || author === undefined) return;
  const requestId = request.id.href;

  const requester = await senderOf(request, dereference(context));
  if (requester === undefined || requester.id === null) return;

  const quote = request.instrumentId;
  const quotable =
    post !== undefined &&
    isFederatedDocument(post, store.now()) &&
    quote !== null &&
    quote.origin === requester.id.origin;

  const sender = await senderKeyPairs(context, author);
  const from = actorId(context, author);
  if (!quotable) {
    await reply(
      context,
      sender,
      requester,
      new Reject({ id: new URL(`#reject/${randomUUID()}`, from), actor: from, object: request }),
    );
    return;
  }

  const asker = requester.id.href;
  const approval = await authorizeQuote(
    config.contentDir,
    author.username,
    {
      quote: quote.href,
      post: articleObjectId(context, post).href,
      request: requestId,
      actor: asker,
    },
    config.now(),
    () =>
      admin.getActivity(requestId, asker) !== undefined &&
      !admin.isTakenBack([requestId, quote.href], asker),
  );
  if (approval === undefined) return;
  const { record, created } = approval;
  if (created) {
    const quoted = {
      title: postLabel(post, context.data.cited),
      url: absoluteUrl(post.permalink, config.baseUrl),
    };
    await noticeQuote(context, record, quoted, requester, request);
  }
  const stamp = quoteAuthorization(context, author, record);
  await reply(
    context,
    sender,
    requester,
    new Accept({
      id: new URL(`#accept/${randomUUID()}`, from),
      actor: from,
      object: request,
      result: stamp,
    }),
  );
  await context.data.replies?.quoteApproved(record.quote);
}

/**
 * Handle an `Accept`: a relay agreeing to the subscription the site asked
 * for, or somebody going to an event.
 *
 * The site follows nothing but relays (its `following` collection stays empty),
 * so an `Accept` addressed to it is an answer to one of the `Follow` activities
 * a relay subscription sends — or a stray, which {@link acceptRelay} recognises
 * as one and leaves alone.
 */
export async function handleAccept(context: SiteInboxContext, accept: Accept): Promise<void> {
  await logActivity(context, accept);
  if (!answersPost(context, accept)) acceptRelay(context.data.admin, accept);
}

/**
 * Handle a `Reject`: a relay refusing the subscription, with whatever it said
 * about why, which the federation screen shows beside the relay.
 */
export async function handleReject(context: SiteInboxContext, reject: Reject): Promise<void> {
  await logActivity(context, reject);
  if (!answersPost(context, reject)) rejectRelay(context.data.admin, reject);
}

function answersPost(context: SiteInboxContext, activity: Accept | Reject): boolean {
  const { config, store } = context.data;
  return (
    activity.objectId !== null &&
    postByObjectId(store, activity.objectId.href, config) !== undefined
  );
}

/**
 * Handle a `Like`, an `Announce` or a `Create`: record it, and ask for the
 * profile of whoever sent it.
 *
 * Nothing about the activity is interpreted here: the conversation reads it
 * back out of the log, which is why the row keeps the whole JSON-LD rather
 * than a few columns of it. The profile is what a conversation names the
 * sender by when they are not a follower, and it is fetched in the
 * background, so the inbox answers without waiting for it.
 */
export async function handleLoggedActivity(
  context: SiteInboxContext,
  activity: Like | Announce | Create,
): Promise<void> {
  const logged = await logActivity(context, activity);
  if (logged === undefined) return;
  if (!logged.repeat && !(activity instanceof Create)) await noticeReaction(context, activity);
  context.data.actorProfiles.capture(logged.actorId);
  if (!(activity instanceof Create)) return;
  await context.data.replies?.received(logged);
  if (context.data.conversation !== undefined) {
    await dropOldestUnplaced(recordsOf(context), context.data.conversation);
  }
}

export async function handleUpdate(context: SiteInboxContext, update: Update): Promise<void> {
  const actor = update.actorId;
  if (actor === null) return;
  if (update.objectId?.href === actor.href) context.data.actorProfiles.renew(actor.href);
  if (context.data.replies === undefined) return;
  const json = await update.toJsonLd({ format: 'compact', contextLoader: context.contextLoader });
  await context.data.replies.edited(actor.href, JSON.stringify(json));
}

/**
 * Write one inbound activity to the log, attributed to the user it was
 * addressed to.
 *
 * Every handled activity but an `Update` goes through here, the follow traffic
 * included, so the log is a record of what the inbox was told rather than of what
 * the inbox ignored, except for what {@link concernsSite} leaves out and what
 * {@link appendInboxActivity} drops.
 *
 * The recipient defaults to the inbox the delivery arrived at —
 * `context.recipient` is the username for a personal inbox and `null` for the
 * shared one — and a caller that has worked out the addressee for itself, as
 * `handleFollow` has, names it instead.
 */
export async function logActivity(
  context: SiteInboxContext,
  activity: Activity,
  recipient: string | undefined = context.recipient ?? undefined,
): Promise<LoggedActivity | undefined> {
  const sender = activity.actorId;
  if (sender === null) return undefined;

  const json = JSON.stringify(
    await activity.toJsonLd({ format: 'compact', contextLoader: context.contextLoader }),
  );
  if (!concernsSite(context.data, activity, json)) return undefined;

  return await appendInboxActivity(recordsOf(context), json, {
    recipient,
    review: context.data.replies?.decide,
  });
}

/** The files this inbox writes, and the index over them. */
function recordsOf(context: Context<FederationContextData>): FederationRecords {
  const { contentDir, dataDir } = context.data.config;
  return { admin: context.data.admin, contentDir, dataDir };
}

/**
 * A remote actor as the follower row that describes it, or `undefined` when
 * it is not deliverable.
 *
 * An actor with no id or no inbox is dropped rather than stored: a follower
 * the site could never deliver to is a row that would only ever fail, and
 * both are the minimum ActivityPub asks of an actor.
 */
export async function followerFrom(
  actor: Actor,
  loaders: { documentLoader: DocumentLoader; contextLoader: DocumentLoader },
): Promise<Omit<NewFollower, 'username'> | undefined> {
  if (actor.inboxId === null) return undefined;
  const profile = await profileFrom(actor, loaders);
  if (profile === undefined) return undefined;

  return {
    ...profile,
    inboxId: actor.inboxId.href,
    sharedInboxId: actor.endpoints?.sharedInbox?.href ?? null,
  };
}

/** The loaders a vocabulary getter needs to follow a link off this context. */
function dereference(context: SiteInboxContext): {
  documentLoader: SiteInboxContext['documentLoader'];
  contextLoader: SiteInboxContext['contextLoader'];
} {
  return { documentLoader: context.documentLoader, contextLoader: context.contextLoader };
}

/** One activity type the inbox handles, and the handler that does. */
export interface InboxListener {
  readonly type: typeof Activity;
  readonly handle: (context: SiteInboxContext, activity: Activity) => Promise<void>;
}

function listener<A extends Activity>(
  type: typeof Activity & (new (...args: never[]) => A),
  handle: (context: SiteInboxContext, activity: A) => Promise<void>,
): InboxListener {
  // Fedify, and receiveActivity below, hand a listener only instances of its
  // own type, so the activity is always an A.
  return { type, handle: (context, activity) => handle(context, activity as A) };
}

/**
 * What the site's inbox does with each activity type: the canonical inbox
 * listens with these, and {@link receiveActivity} dispatches through them.
 */
export const INBOX_LISTENERS: readonly InboxListener[] = [
  listener(Follow, handleFollow),
  listener(Accept, handleAccept),
  listener(Reject, handleReject),
  listener(Undo, handleUndo),
  listener(Delete, handleDelete),
  listener(Like, handleLoggedActivity),
  listener(Announce, handleLoggedActivity),
  listener(Create, handleLoggedActivity),
  listener(Update, handleUpdate),
  listener(QuoteRequest, handleQuoteRequest),
];

/**
 * Handle an activity another inbox has already verified, as the site's own
 * inbox would: what a plugin's federation hands over.
 *
 * The activity arrives as JSON-LD and is parsed here with this core's
 * vocabulary, because the plugin's copy of Fedify is not this one and a type
 * check across the two would fail. `recipient` is the username of the
 * personal inbox it arrived at, or `null` for a shared one.
 */
export async function receiveActivity(
  context: Context<FederationContextData>,
  json: unknown,
  recipient: string | null,
): Promise<void> {
  const activity = await Activity.fromJsonLd(json, {
    documentLoader: context.documentLoader,
    contextLoader: context.contextLoader,
  });
  const found = INBOX_LISTENERS.find((entry) => activity instanceof entry.type);
  if (found === undefined) return;
  await found.handle(withRecipient(context, recipient), activity);
}

/**
 * A context wearing one delivery's recipient. A `Proxy` rather than a copy,
 * because Fedify's context is a class with private state its methods need.
 * Forwarding needs the bytes that arrived, which only the receiving inbox
 * holds, so it is refused.
 */
function withRecipient(
  context: Context<FederationContextData>,
  recipient: string | null,
): SiteInboxContext {
  return new Proxy(context as unknown as SiteInboxContext, {
    get(target, property) {
      if (property === 'recipient') return recipient;
      if (property === 'forwardActivity') {
        return () => {
          throw new Error('An activity handed over by a plugin cannot be forwarded.');
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

async function reply(
  context: SiteInboxContext,
  sender: SenderKeyPair[],
  recipient: Actor,
  activity: Accept | Reject,
): Promise<void> {
  const held = await holdOutbound(context.data.settings, context.data.config, {
    kind: 'activitypub',
    what: `${activity instanceof Accept ? 'Accept' : 'Reject'} ${activity.id?.href ?? ''}`,
    to: [recipient.inboxId?.href ?? recipient.id?.href ?? ''],
  });
  if (!held) await context.sendActivity(sender, recipient, activity);
}
