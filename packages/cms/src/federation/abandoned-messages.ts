import { putBackAbandonedMessages, MAX_PUT_BACKS } from '../store/messages-in-hand.ts';
import { oneLineMessageOf } from '../util/errors.ts';

export const HELD_MESSAGES_CHECK_MS = 5000;

/**
 * Put back in the queue what a process that ended left unhandled, and unlock
 * its ordering keys. While another running process holds a message, as a
 * server that is retiring may, look again until it has finished or ended.
 * Returns how to stop looking.
 */
export function takeOverAbandonedMessages(
  dataDir: string,
  { checkMs = HELD_MESSAGES_CHECK_MS, log = console.error } = {},
): () => void {
  let timer: NodeJS.Timeout | undefined;

  function check(): void {
    const { stillHeld, givenUp } = putBackAbandonedMessages(dataDir);
    for (const message of givenUp) {
      log(
        `The federation queue gave up on ${oneLineMessageOf(message)}: the server ended ${String(MAX_PUT_BACKS + 1)} times while handling it.`,
      );
    }
    if (stillHeld > 0) timer = setTimeout(checkAgain, checkMs).unref();
  }

  function checkAgain(): void {
    try {
      check();
    } catch (error) {
      log(`Could not look for unhandled federation messages: ${oneLineMessageOf(error)}`);
      timer = setTimeout(checkAgain, checkMs).unref();
    }
  }

  check();
  return () => {
    clearTimeout(timer);
  };
}
