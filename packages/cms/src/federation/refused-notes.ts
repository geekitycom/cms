import path from 'node:path';

import { readFileIfPresentSync, updateFileAtomically } from '../files/atomic.ts';
import { messageOf } from '../util/errors.ts';
import { isRecord } from '../util/guards.ts';

/** Where the refused notes are kept, relative to the content directory. */
const REFUSED_NOTES_FILE = '_data/federation/refusedNotes.json';

/**
 * A note a moderator deleted, or one edit of a note, which the site must not
 * show or queue again. The content directory is published, so this holds ids
 * and none of the words.
 */
export interface RefusedNote {
  readonly id: string;
  /** Whose note it was. Absent for a migrated comment, which names no account. */
  readonly actor?: string | undefined;
  /** The key of the edit that is refused, when it is not the note itself. */
  readonly edit?: string | undefined;
}

/** The refused notes, read from the file on each call, so an edit by hand counts at once. */
export class RefusedNotes {
  readonly #refused: ReadonlySet<string>;
  readonly notes: readonly RefusedNote[];
  readonly edits: readonly RefusedNote[];

  constructor(refused: readonly RefusedNote[]) {
    this.notes = refused.filter(({ edit }) => edit === undefined);
    this.edits = refused.filter(({ edit }) => edit !== undefined);
    this.#refused = new Set(refused.map(keyOf));
  }

  /** Whether a note is refused when this actor sends it. */
  has(id: string | null, actor: string): boolean {
    return (
      id !== null && (this.#refused.has(keyOf({ id, actor })) || this.#refused.has(keyOf({ id })))
    );
  }

  /** Whether this edit of an account's note is refused. */
  hasEdit(id: string, actor: string, edit: string): boolean {
    return this.#refused.has(keyOf({ id, actor, edit }));
  }
}

/** The site's refused notes. A damaged file throws with its name in the message. */
export function readRefusedNotes(contentDir: string): RefusedNotes {
  const file = refusedNotesFile(contentDir);
  return new RefusedNotes(parseRefusedNotes(readFileIfPresentSync(file), file));
}

/** Add a note or an edit to the list, on disk before this resolves. */
export async function refuseNote(contentDir: string, note: RefusedNote): Promise<void> {
  const file = refusedNotesFile(contentDir);
  await updateFileAtomically(
    file,
    (current) => {
      const refused = parseRefusedNotes(current, file);
      const next = refused.some((one) => keyOf(one) === keyOf(note)) ? refused : [...refused, note];
      return `${JSON.stringify(next, null, 2)}\n`;
    },
    { durable: true },
  );
}

function refusedNotesFile(contentDir: string): string {
  return path.join(contentDir, ...REFUSED_NOTES_FILE.split('/'));
}

function keyOf({ id, actor, edit }: RefusedNote): string {
  return JSON.stringify([id, actor, edit]);
}

function parseRefusedNotes(source: string | undefined, file: string): RefusedNote[] {
  if (source === undefined) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new Error(`${file} could not be read as JSON: ${messageOf(error)}`, { cause: error });
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`${file} should be a list of refused notes, one object per note.`);
  }
  return parsed.map((entry: unknown, index) => {
    const { id, actor, edit } = isRecord(entry) ? entry : {};
    if (
      typeof id !== 'string' ||
      id === '' ||
      (actor !== undefined && typeof actor !== 'string') ||
      (edit !== undefined && typeof edit !== 'string')
    ) {
      throw new Error(`${file}: entry ${String(index + 1)} should have an "id" and an "actor".`);
    }
    return {
      id,
      ...(actor === undefined ? {} : { actor }),
      ...(edit === undefined ? {} : { edit }),
    };
  });
}
