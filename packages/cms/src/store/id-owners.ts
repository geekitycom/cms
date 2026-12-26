import type { AdminStore, InboxActivity } from './admin-store.ts';
import { onSameOrigin, ownNoteOf, replyFrom, REPLY_ACTIVITY_TYPE } from './inbox-replies.ts';
import type { Reply } from './inbox-replies.ts';

/**
 * Which actor owns each id these activities use: the ids of the activities
 * themselves, and of the notes they created.
 *
 * The first valid claim keeps an id, so the activities are given oldest first.
 * A valid claim is an activity id on its sender's own origin, or a note
 * {@link ownNoteOf} accepts. A `Create` that names its note by id alone claims
 * nothing.
 */
export function ownersOf(activities: readonly InboxActivity[]): Map<string, string> {
  const owners = new Map<string, string>();
  const claim = (id: string, actorId: string): void => {
    if (!owners.has(id)) owners.set(id, actorId);
  };
  for (const activity of activities) {
    const { activityId, actorId } = activity;
    if (activityId !== null && onSameOrigin(activityId, actorId)) claim(activityId, actorId);
    if (activity.activityType !== REPLY_ACTIVITY_TYPE) continue;
    const note = ownNoteOf(activity.json);
    if (note !== undefined) claim(note.id, actorId);
  }
  return owners;
}

/** Which actor owns one id, by everything the log holds, or `undefined`. */
export function ownerOf(admin: AdminStore, id: string): string | undefined {
  const named = admin.getInboxActivity(id);
  const about = admin.listActivitiesAbout([id]);
  const activities = named === undefined ? about : [...about, named];
  return ownersOf(activities.sort((left, right) => left.id - right.id)).get(id);
}

/** The reply an activity carries, when its sender owns the note's id. */
export function ownedReplyFrom(admin: AdminStore, activity: InboxActivity): Reply | undefined {
  const reply = replyFrom(activity);
  if (reply === undefined || ownerOf(admin, reply.id) !== activity.actorId) return undefined;
  return reply;
}
