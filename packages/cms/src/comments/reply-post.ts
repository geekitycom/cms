import type { Document } from '../content/document.ts';
import { blankForm } from '../content/document-form.ts';
import { POST_KIND } from '../content/document-kind.ts';
import { writeDocument } from '../content/write.ts';
import type { DocumentSite, WriteOutcome } from '../content/write.ts';
import { absoluteUrl } from '../util/url.ts';
import { visibleReply } from './conversation.ts';
import { commentPageHref } from '../content/guids.ts';
import type { Conversation, Interaction } from './conversation.ts';
import { commentKeys, commentProblems } from './submission.ts';
import type { CommentForm, CommentRefusal, CommentThrottle } from './submission.ts';

/**
 * What a signed-in user's reply becomes, from the
 * thread or the moderation screen: a reply post, written through
 * the same path as the editor and Micropub, so it federates, sends its
 * webmentions, fetches its reply context and tells the commenter it answers
 * the way any reply post does. The thread shows it inline because its
 * `in-reply-to` names what it answers there.
 */

/** What {@link writeReplyPost} writes. */
export interface ReplyPostWrite {
  /** The post whose thread it is said in. */
  readonly document: Document;
  /** What it answers in that thread, or `undefined` for the post itself. */
  readonly answered: Answered | undefined;
  readonly body: string;
  /** Public when set; Unlisted, its own page and no listing or feed, otherwise. */
  readonly listed: boolean;
}

/** Enough of a reply, a thread entry or a stored comment, to name it. */
export type Answered = Pick<Interaction, 'source' | 'id' | 'guid' | 'url'>;

/** Save a signed-in user's reply as a reply post. */
export async function writeReplyPost(
  site: DocumentSite,
  write: ReplyPostWrite,
): Promise<WriteOutcome> {
  const { baseUrl } = site.config;
  return await writeDocument(site, {
    kind: POST_KIND,
    document: undefined,
    draft: false,
    form: {
      ...blankForm(POST_KIND, site.timezone, site.store.now()),
      body: write.body,
      inReplyTo:
        write.answered === undefined
          ? absoluteUrl(write.document.permalink, baseUrl)
          : answeredAt(write.answered, baseUrl),
      visibility: write.listed ? 'public' : 'unlisted',
    },
  });
}

/** What {@link submitReplyPost} needs around a submission. */
export interface SubmitReplyPostOptions {
  /** The write path behind the editor and Micropub, as this request reaches it. */
  readonly site: DocumentSite;
  /** The post whose thread the reply was written in. */
  readonly document: Document;
  /** That post's thread, which the form's `in_reply_to` names an entry of. */
  readonly conversation: Conversation;
  readonly form: CommentForm;
  readonly throttle: CommentThrottle;
  readonly address?: string | undefined;
}

/** What became of a signed-in reply. */
export type ReplyPostOutcome =
  | { readonly kind: 'saved'; readonly saved: Document }
  | { readonly kind: 'refused'; readonly refusal: CommentRefusal };

/** Take a signed-in reply from the thread and save it as a reply post. */
export async function submitReplyPost(options: SubmitReplyPostOptions): Promise<ReplyPostOutcome> {
  const { form, throttle } = options;

  const problems = commentProblems(form, true);
  if (Object.keys(problems).length > 0) return refused({ kind: 'invalid', problems });

  const wait = throttle.take(commentKeys(options.address));
  if (wait !== undefined) return refused({ kind: 'rate-limited', retryAfter: wait });

  const written = await writeReplyPost(options.site, {
    document: options.document,
    answered: visibleReply(options.conversation.replies, form.inReplyTo.trim()),
    body: form.body.trim(),
    listed: form.listed.trim() !== '',
  });

  if (written.outcome !== 'saved') {
    const message = written.outcome === 'refused' ? written.message : 'That reply was not saved.';
    return refused({ kind: 'invalid', problems: { body: message } });
  }
  return { kind: 'saved', saved: written.saved };
}

/**
 * The URL a reply post answering this entry names: a comment written here by
 * its own page, a webmention by the page it was sent from, a fediverse reply by
 * the note's id, which an imported one has as its guid, and a reply post by its
 * permalink.
 */
function answeredAt(reply: Answered, baseUrl: string): string {
  switch (reply.source) {
    case 'comment':
      return absoluteUrl(commentPageHref(reply.id), baseUrl);
    case 'activitypub':
      return reply.guid;
    case 'webmention':
    case 'post':
      return absoluteUrl(reply.url ?? reply.id, baseUrl);
  }
}

function refused(refusal: CommentRefusal): ReplyPostOutcome {
  return { kind: 'refused', refusal };
}
