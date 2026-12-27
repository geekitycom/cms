import {
  CSRF_FIELD,
  FORM_LOADED_FIELD,
  FORM_TRAP_FIELD,
  formTimingRefusal,
  trapped,
} from '../forms/protection.ts';
import type { CommentChecker } from '../forms/checker.ts';
import { askChallenge } from '../forms/challenge.ts';
import type { FormChallenge } from '../forms/challenge.ts';
import type { AdminStore, PostComment } from '../store/admin-store.ts';
import type { Document } from '../content/document.ts';
import { postLabel } from '../content/post-type.ts';
import type { CitedPageReader } from '../content/citation.ts';
import { addressKey } from '../util/address-key.ts';
import { absoluteUrl } from '../util/url.ts';
import { renderCommentMarkdown } from './markdown.ts';
import { intakeComment } from './intake.ts';
import type { CommentNotices, ProposedComment } from './intake.ts';
import type { CommentRecords, DeletedPosts } from './records.ts';

/**
 * What happens between somebody pressing Post and a proposed comment.
 *
 * Two defences refuse a submission before anything is proposed: the age of the
 * form, and the per-address rate limit, so one machine cannot post a hundred
 * comments while a moderator sleeps. The honeypot comes third and refuses
 * nothing: what it catches is proposed with a verdict of spam. It and the
 * form's age are `forms/protection.ts`, shared with the contact form so the two
 * public forms cannot drift into different rules.
 *
 * What gets past the first two is handed to {@link intakeComment}, which is where
 * every comment on this site is written whatever proposed it: the checker, the
 * verdict-to-status rule, the file, the index and the notice all live there, so
 * a form submission and a webmention cannot be treated by two sets of rules.
 */

// Re-exported where they have always been, so a site that imported them from
// the package, and the modules in here that did, are unaffected by the move.
export {
  hashClientAddress,
  MAXIMUM_FORM_AGE_SECONDS,
  MINIMUM_SUBMIT_SECONDS,
} from '../forms/protection.ts';

/** The fields the comment form submits. */
export const COMMENT_FIELDS = {
  /** The post being commented on. The form sends its permalink. */
  post: 'post',
  /** The commenter's name. Required. */
  name: 'name',
  /** Their email. Optional, and never shown. */
  email: 'email',
  /** Their website. Optional. */
  url: 'url',
  /** The comment itself, as Markdown. Required. */
  body: 'body',
  /** The comment being answered, or empty for one answering the post. */
  inReplyTo: 'in_reply_to',
  /** The honeypot, which every public form here spells the same way. */
  trap: FORM_TRAP_FIELD,
  /** When the form was rendered, in epoch milliseconds. */
  loaded: FORM_LOADED_FIELD,
  /**
   * The CSRF token, which only the signed-in form carries.
   *
   * Spelled exactly as every admin form spells it, because it is the same
   * per-session token and is checked by the same comparison.
   */
  csrf: CSRF_FIELD,
  /**
   * "Tell me when somebody answers this."
   *
   * A checkbox, so any non-empty value is a yes. It only ever means anything
   * alongside an email address, and the form only offers it when the site can
   * actually send mail.
   */
  notify: 'notify',
  /**
   * "Include in posts and feeds", which only the signed-in form carries:
   * ticked, the reply post is Public; left empty, Unlisted. A
   * stranger's form has no such box, and one sent anyway is never read.
   */
  listed: 'listed',
} as const;

/** A submitted comment form, as strings, which is what a form has. */
export type CommentForm = Record<
  | 'post'
  | 'name'
  | 'email'
  | 'url'
  | 'body'
  | 'inReplyTo'
  | 'trap'
  | 'loaded'
  | 'notify'
  | 'csrf'
  | 'listed',
  string
>;

/** How many comments one address may post in one window. */
export const COMMENT_RATE_LIMIT = 5;

/** How long that window is, from the first comment in it. */
export const COMMENT_RATE_WINDOW_SECONDS = 600;

/** The longest a name may be. */
export const MAXIMUM_NAME_LENGTH = 80;

/** The longest an email or a website may be. */
export const MAXIMUM_URL_LENGTH = 500;

/** The longest a comment may be, in characters. */
export const MAXIMUM_BODY_LENGTH = 10_000;

/** What a form got wrong, one message per field. Empty means it is fine. */
export type CommentProblems = Partial<Record<'name' | 'email' | 'url' | 'body', string>>;

/**
 * What is wrong with a submitted comment, as a person would be told it.
 *
 * Only the things a person can fix. The honeypot, the form's age and the rate
 * limit are not here: none of them is the commenter's mistake, and two of them
 * should not be explained to whoever tripped them.
 *
 * A signed-in commenter is asked for nothing but the comment, so
 * only the comment is checked: the name, the email and the website come off
 * the account and there are no boxes on the form to put anything right in.
 */
export function commentProblems(form: CommentForm, signedIn = false): CommentProblems {
  const problems: CommentProblems = {};

  const body = form.body.trim();
  if (body === '') problems.body = 'A comment needs something in it.';
  else if (body.length > MAXIMUM_BODY_LENGTH) {
    problems.body = `That comment is longer than ${String(MAXIMUM_BODY_LENGTH)} characters.`;
  }

  if (signedIn) return problems;

  const name = form.name.trim();
  if (name === '') problems.name = 'A comment needs a name to go under.';
  else if (name.length > MAXIMUM_NAME_LENGTH) {
    problems.name = `That name is longer than ${String(MAXIMUM_NAME_LENGTH)} characters.`;
  }

  const email = form.email.trim();
  if (email !== '' && !isEmail(email)) {
    problems.email =
      'That does not look like an email address. Leave it empty if you would rather.';
  }

  const url = form.url.trim();
  if (url !== '' && normalizeWebsite(url) === undefined) {
    problems.url = 'A website is an http:// or https:// address.';
  }

  return problems;
}

/** Why a submission did not become a comment. */
export type CommentRefusal =
  /** The form said something a person can put right. */
  | { kind: 'invalid'; problems: CommentProblems }
  /** The form was submitted faster than a person types. */
  | { kind: 'too-quick' }
  /** The form was rendered too long ago to still be one. */
  | { kind: 'stale' }
  /** This address has posted enough for now. `retryAfter` is in seconds. */
  | { kind: 'rate-limited'; retryAfter: number }
  /** A checker said to throw it away. */
  | { kind: 'discarded' }
  /** The post was deleted for good while the comment was being checked. */
  | { kind: 'no-post' };

/** What became of a submission. */
export type CommentOutcome =
  { kind: 'stored'; comment: PostComment } | { kind: 'refused'; refusal: CommentRefusal };

/** What {@link submitComment} needs around it. */
export interface SubmitCommentOptions {
  /** The files and the index a stored comment goes into. */
  records: CommentRecords;
  posts: DeletedPosts;
  /** The post being commented on. */
  document: Document;
  cited: CitedPageReader;
  /** What was submitted. */
  form: CommentForm;
  /** Where the site keeps the address salt. */
  dataDir: string;
  /** The site's public origin, for the checker and the stored links. */
  baseUrl: string;
  /** The checker, when the site named one. */
  checker?: CommentChecker | undefined;
  challenge?: FormChallenge | undefined;
  challengeToken?: string | undefined;
  /** Who to tell about what lands, handed straight to the intake. */
  notices?: CommentNotices | undefined;
  /** Where the request came from, as far as the site can tell. */
  address?: string | undefined;
  /** The `User-Agent` header, for the checker. */
  userAgent?: string | undefined;
  /** The `Referer` header, for the checker. */
  referrer?: string | undefined;
  /** The rate limiter, kept by the mount so it outlives one request. */
  throttle: CommentThrottle;
  /**
   * Whether "tell me about replies" is worth recording, which it is when the
   * site can send mail at all.
   *
   * Read per submission rather than assumed, so a site that has just pasted a
   * mail credential starts honouring the box on the very next comment, and one
   * that removed the credential stops storing an intention it cannot keep.
   */
  notifiable?: boolean | undefined;
  /** The clock. */
  now: Date;
}

export interface CommentThrottle {
  /**
   * Seconds before this address may post again, or `undefined` once this
   * submission is counted against it.
   */
  take(keys: readonly string[]): number | undefined;
}

/**
 * Take a submitted form and, if it survives everything, store the comment.
 *
 * The caller has already decided that the post is open: whether a form should
 * exist at all is {@link commentsOpen}'s question, and asking it here as well
 * would let the two answers differ.
 */
export async function submitComment(options: SubmitCommentOptions): Promise<CommentOutcome> {
  const { records, document, form, throttle } = options;
  const { now } = options;
  const problems = commentProblems(form);
  if (Object.keys(problems).length > 0) return refused({ kind: 'invalid', problems });

  const timing = formTimingRefusal(form.loaded, now);
  if (timing !== undefined) return refused({ kind: timing });

  const wait = throttle.take(commentKeys(options.address));
  if (wait !== undefined) return refused({ kind: 'rate-limited', retryAfter: wait });

  // A text browser shows the honeypot, so a person can fill it in: what it
  // catches is filed as spam, where a moderator can find it.
  const caught = trapped(form.trap);
  const challenged = caught
    ? 'unknown'
    : await askChallenge(options.challenge, {
        token: options.challengeToken ?? '',
        address: options.address,
        type: 'comment',
      });

  const markdown = form.body.trim();
  const author = {
    name: form.name.trim(),
    url: normalizeWebsite(form.url.trim()) ?? null,
    email: form.email.trim() === '' ? null : form.email.trim(),
    // A form asks for no picture: only a webmention brings one.
    avatar: null,
  };
  const proposed: ProposedComment = {
    permalink: document.permalink,
    source: 'comment',
    kind: 'reply',
    author,
    content: { markdown, html: renderCommentMarkdown(markdown) },
    submitted: now.toISOString(),
    // A parent that cannot be answered is dropped and the comment kept: it goes
    // under the post, and its author is told nothing about the parent.
    inReplyTo:
      answerableComment(records.admin, document.permalink, form.inReplyTo.trim())?.id ?? null,
    // A comment written here lives here: only a webmention has a page of its
    // own somewhere else.
    url: null,
    // Only ever true when there is an address to send to. A box ticked with
    // the email field empty is somebody asking to be told at nowhere.
    notify: options.notifiable === true && form.notify.trim() !== '' && author.email !== null,
  };

  const outcome = await intakeComment({
    records,
    posts: options.posts,
    origin: 'form',
    comment: proposed,
    post: {
      title: postLabel(document, options.cited),
      url: absoluteUrl(document.permalink, options.baseUrl),
    },
    dataDir: options.dataDir,
    baseUrl: options.baseUrl,
    checker: options.checker,
    challenge: challenged,
    verdict: caught ? 'spam' : undefined,
    notices: options.notices,
    address: options.address,
    userAgent: options.userAgent,
    referrer: options.referrer,
  });

  if (outcome.kind === 'stored') return { kind: 'stored', comment: outcome.comment };
  return refused({ kind: outcome.kind === 'no-post' ? 'no-post' : 'discarded' });
}

/**
 * The stored comment a visitor may answer by this id: an approved reply on
 * this very post, which is one they can see in its thread.
 */
export function answerableComment(
  admin: Pick<AdminStore, 'getComment'>,
  permalink: string,
  id: string,
): PostComment | undefined {
  const parent = admin.getComment(id);
  return parent?.permalink === permalink && parent.status === 'approved' && parent.kind === 'reply'
    ? parent
    : undefined;
}

/** The keys a submission is rate limited against. */
export function commentKeys(address: string | undefined): string[] {
  return address === undefined ? [] : [`comment:${addressKey(address)}`];
}

/**
 * A submitted website as the absolute URL it means, or `undefined` when it
 * means none.
 *
 * A bare `example.com` becomes `https://example.com/`, because that is what
 * somebody typing it meant and refusing it would be pedantry; anything whose
 * scheme is not http or https is refused, because it is going on a page as a
 * link. `example.com:8080` is a host and its port, and a user name or password
 * in the address is dropped, so the link shows the host it goes to.
 */
export function normalizeWebsite(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > MAXIMUM_URL_LENGTH) return undefined;

  const named = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !HOST_AND_PORT.test(trimmed);
  const candidate = named ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return undefined;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.hostname === '') return undefined;
  // An email address typed here would become a link to its mail host.
  if (!named && url.username !== '') return undefined;
  url.username = '';
  url.password = '';
  return url.href;
}

/** A dotted host and port, such as `example.com:8080`, which `new URL` would read as a scheme and a path. */
const HOST_AND_PORT = /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+:\d{1,5}(?:[/?#]|$)/;

/**
 * Whether something looks like an email address.
 *
 * Deliberately loose. The address is never shown and nothing is ever sent to
 * it, so the only thing checking it buys is
 * catching a typo; a stricter rule would refuse valid addresses and buy
 * nothing.
 */
function isEmail(value: string): boolean {
  if (value.length > MAXIMUM_URL_LENGTH) return false;
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(value);
}

function refused(refusal: CommentRefusal): CommentOutcome {
  return { kind: 'refused', refusal };
}
