import type { AdminStore, InboxActivity } from './admin-store.ts';
import { ownNoteOf, replyFrom, REPLY_ACTIVITY_TYPE } from './inbox-replies.ts';
import type { Reply } from './inbox-replies.ts';

/** The first valid claim keeps a note's id, so the activities are given oldest first. */
export function ownersOf(activities: readonly InboxActivity[]): Map<string, string> {
  const owners = new Map<string, string>();
  for (const activity of activities) {
    if (activity.activityType !== REPLY_ACTIVITY_TYPE) continue;
    const note = ownNoteOf(activity.json);
    if (note !== undefined && !owners.has(note.id)) owners.set(note.id, activity.actorId);
  }
  return owners;
}

export function ownerOf(admin: AdminStore, id: string): string | undefined {
  return ownersOf(admin.listActivitiesAbout([id])).get(id);
}

export type OwnerLookup = (id: string) => string | undefined;

/** {@link ownerOf} for one operation: each id is read from the log once, and a `known` one never. */
export function ownerLookup(
  admin: AdminStore,
  known: ReadonlyMap<string, string> = new Map(),
): OwnerLookup {
  const found = new Map<string, string | undefined>(known);
  return (id) => {
    if (!found.has(id)) found.set(id, ownerOf(admin, id));
    return found.get(id);
  };
}

export function ownedReplyFrom(
  admin: AdminStore,
  activity: InboxActivity,
  owner: OwnerLookup = ownerLookup(admin),
): Reply | undefined {
  const reply = replyFrom(activity);
  if (reply === undefined || owner(reply.id) !== activity.actorId) return undefined;
  return reply;
}
