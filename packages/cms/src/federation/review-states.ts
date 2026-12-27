import { heldComment } from '../comments/conversation.ts';
import type { AdminStore, InboxActivity, ReplyDecision } from '../store/admin-store.ts';
import { quoteFrom } from '../store/inbox-replies.ts';
import { readAllQuoteAuthorizations } from './quotes.ts';

/**
 * Where a logged reply or quote stands. A quote the site has given no approval
 * is `unapproved`: it is on no page and in no queue, whatever the log says.
 */
export type ReviewState = ReplyDecision | 'unapproved';

/** The {@link ReviewState} of each of these rows that is a reply or a quote, by row id. */
export function reviewStates(
  admin: AdminStore,
  contentDir: string,
  rows: readonly InboxActivity[],
): Map<number, ReviewState> {
  const states = new Map<number, ReviewState>(admin.replyDecisions(rows.map(({ id }) => id)));
  const quotes = rows.flatMap((row) => {
    const quote = quoteFrom(row);
    return quote === undefined ? [] : [{ row, quote }];
  });
  if (quotes.length === 0) return states;

  const approved = new Set(
    readAllQuoteAuthorizations(contentDir).map(({ quote, actor }) => `${quote} ${actor}`),
  );
  for (const { row, quote } of quotes) {
    if (heldComment(admin, quote.id) !== undefined) continue;
    if (!approved.has(`${quote.id} ${quote.actorId}`)) states.set(row.id, 'unapproved');
    else if (!states.has(row.id)) states.set(row.id, 'shown');
  }
  return states;
}
