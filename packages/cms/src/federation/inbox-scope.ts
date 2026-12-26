import { Announce, Create, Like, Undo } from '@fedify/vocab';
import type { Activity } from '@fedify/vocab';

import { listUsers } from '../site/users.ts';
import { activityObject, QUOTE_PROPERTIES, uriOf } from '../store/inbox-replies.ts';
import { isRecord } from '../util/guards.ts';
import { postByObjectId } from './article.ts';
import type { FederationContextData } from './federation.ts';
import { readObjectIds } from './object-ids.ts';
import { readAllQuoteAuthorizations } from './quotes.ts';

/**
 * Whether the log keeps an activity: whether it has to do with this site.
 *
 * A relay, or a server that sends its shared inboxes more than they asked for,
 * delivers likes, boosts and posts that are about somebody else's posts. They
 * are answered like the rest and not logged, and neither is an `Undo` of such a
 * like or boost. Any other activity handed to this is always kept.
 */
export function concernsSite(
  data: FederationContextData,
  activity: Activity,
  json: string,
): boolean {
  if (activity instanceof Like || activity instanceof Announce) {
    return isOfSite(data, activity.objectId?.href ?? null);
  }
  if (activity instanceof Undo) return undoesSomethingHere(data, json);
  if (activity instanceof Create) return createConcernsSite(data, json);
  return true;
}

/**
 * Whether the site has anything from an account. Servers announce a deleted account
 * to every server they know, so most announcements are about accounts unknown here.
 */
export function knowsAccount(data: FederationContextData, actorId: string): boolean {
  return (
    data.admin.isKnownActor(actorId) ||
    readAllQuoteAuthorizations(data.config.contentDir).some(({ actor }) => actor === actorId)
  );
}

/**
 * Whether an object is this site's: anything at its own address, so a post that
 * is unpublished or deleted for now counts too; a post that kept the id it had
 * on another site; any id the site has sent a `Delete` for; or a reply or a
 * comment in a conversation here, which the dashboard and the federation screen
 * count reactions to.
 */
function isOfSite(data: FederationContextData, objectId: string | null): boolean {
  if (objectId === null) return false;
  const { config, conversation, store } = data;
  return (
    isAtSite(data, objectId) ||
    postByObjectId(store, objectId, config) !== undefined ||
    readObjectIds(config.contentDir).deleted.includes(objectId) ||
    conversation?.documentOf(objectId) !== undefined
  );
}

function isAtSite({ config }: FederationContextData, id: string): boolean {
  return URL.canParse(id) && new URL(id).host === new URL(config.baseUrl).host;
}

/** An `Undo` that names what it undoes by id alone is kept: there is no telling what that was. */
function undoesSomethingHere(data: FederationContextData, json: string): boolean {
  const undone = activityObject(json);
  if (undone === undefined || (undone['type'] !== 'Like' && undone['type'] !== 'Announce')) {
    return true;
  }
  const about = uriOf(undone['object']);
  if (about === null || isOfSite(data, about)) return true;
  const id = uriOf(undone);
  return data.admin.listActivitiesAbout([about]).some((logged) => logged.activityId === id);
}

/**
 * A post concerns the site when it quotes something here or is addressed to
 * somebody here, and when it answers anything at all: a reply can arrive before
 * the reply it answers, and is placed when that one comes.
 */
function createConcernsSite(data: FederationContextData, json: string): boolean {
  const note = activityObject(json);
  if (note === undefined || uriOf(note['inReplyTo']) !== null) return true;
  if (QUOTE_PROPERTIES.some((property) => isOfSite(data, uriOf(note[property])))) return true;

  const actorIds = new Set(listUsers(data.config.dataDir).map((user) => user.actorId));
  const { to, cc, audience, tag } = note;
  const mentioned = listed(tag).map((one) => (isRecord(one) ? one['href'] : undefined));
  return [to, cc, audience, mentioned].flatMap(listed).some((one) => {
    const id = uriOf(one);
    return id !== null && (isAtSite(data, id) || actorIds.has(id));
  });
}

function listed(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}
