import { removeInboxActivities } from './records.ts';
import type { FederationRecords } from './records.ts';

/**
 * How many `Undo` and `Delete` activities of things the site does not have are
 * kept, in case what they take back arrives.
 */
export const MAX_UNMATCHED_WITHDRAWALS = 2000;

/** How many go beyond the excess, so that the log is not rewritten for each new one. */
const DROPPED_AT_ONCE = 500;

/**
 * Drop the oldest withdrawals that take back nothing in the log, once there are
 * more than {@link MAX_UNMATCHED_WITHDRAWALS}. One that takes something back stays,
 * because it is what keeps that off the page.
 */
export async function dropOldestUnmatched(records: FederationRecords): Promise<void> {
  const excess = records.admin.countUnmatchedWithdrawals() - MAX_UNMATCHED_WITHDRAWALS;
  if (excess <= 0) return;
  await removeInboxActivities(
    records,
    records.admin.listUnmatchedWithdrawals(excess + DROPPED_AT_ONCE),
  );
}
