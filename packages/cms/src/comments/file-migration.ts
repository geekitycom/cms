import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { isDocumentPath, isWalkableDirectory } from '../content/content-tree.ts';
import type { Document } from '../content/document.ts';
import { webmentionKey } from '../content/guids.ts';
import { parseDocument } from '../content/parser.ts';
import { isGone, isServed } from '../content/served.ts';
import { readFileIfPresentSync, writeFileAtomicallySync } from '../files/atomic.ts';
import { COMMENT_EMAILS, dataFolder, dataPath } from '../files/data-files.ts';
import { messageOf } from '../util/errors.ts';
import { isRecord } from '../util/guards.ts';
import {
  COMMENT_EMAILS_FILE_MODE,
  commentFileName,
  commentFileNames,
  commentsDirectory,
  contactsIn,
  contactsJson,
  mergedContact,
} from './records.ts';
import type { CommentContact, CommentRecords } from './records.ts';

export interface MigrateCommentFilesOptions {
  readonly now: Date;
  readonly wikiBase?: string | undefined;
}

/**
 * Name every comment file after the permalink of the post it is on.
 *
 * Posts with one slug shared a file. A webmention's key says which of them it
 * was sent to. Nothing says that for the other entries, so they all go to one
 * post. A file whose post is nowhere is named after the permalink it holds, so
 * the comments are there if the post comes back. While a document cannot be
 * read, a post that is not found may be that document, so its comment file
 * keeps its name until a later boot can tell. A comment file that cannot be
 * read, or whose emails cannot, is left alone.
 *
 * The new file is written before the old one is removed, and the emails follow
 * afterwards, so a boot stopped anywhere loses nothing and the next one
 * finishes the job.
 *
 * Run it after the other comment migrations and before anything else can write
 * a comment. Returns how many files it renamed.
 */
export function migrateCommentFiles(
  records: Pick<CommentRecords, 'contentDir' | 'dataDir'>,
  options: MigrateCommentFilesOptions,
): number {
  const { contentDir, dataDir } = records;
  const misnamed = commentFileNames(contentDir).flatMap((name) => {
    const file = commentFileAt(contentDir, name);
    if (file === undefined || (file.post !== '' && commentFileName(file.post) === name)) return [];
    return [{ name, file }];
  });

  let renamed = 0;
  const shared: string[] = [];
  const { documents, unread } =
    misnamed.length === 0
      ? { documents: [], unread: [] }
      : documentsOnDisk(contentDir, options.wikiBase);
  for (const { name, file } of misnamed) {
    if (emailsAt(dataDir, name) === undefined) continue;
    const home = homeOf(documents, name, file.post, options.now);
    if (!home.found && unread.length > 0) {
      const post = file.post === '' ? 'it names no post' : `its post ${file.post} was not found`;
      console.warn(
        `The comment file ${name} keeps its name until the next boot: ${post}, and these could not be read: ${unread.join(', ')}.`,
      );
      continue;
    }
    const { permalink, candidates, others } = home;
    const entriesOf = new Map<string, readonly unknown[]>([[permalink, []]]);
    let untold = 0;
    for (const entry of file.entries) {
      const sentTo = postSentTo(entry, candidates);
      if (sentTo === undefined) untold += 1;
      const on = sentTo ?? permalink;
      entriesOf.set(on, [...(entriesOf.get(on) ?? []), entry]);
    }
    try {
      if (!moveCommentFile(contentDir, name, file, permalink, entriesOf)) continue;
    } catch (error) {
      console.warn(`A comment file was not renamed: ${messageOf(error)}`);
      continue;
    }
    renamed += 1;
    if (others.length > 0 && untold > 0) {
      shared.push(`${permalink} has the comments it shared with ${others.join(' and ')}`);
    }
  }
  moveEmailsToTheirComments(records);

  if (renamed > 0) {
    console.log(`Renamed ${String(renamed)} comment file(s) after the permalink of their post.`);
  }
  if (shared.length > 0) {
    console.warn(
      `Posts with the same slug shared a comment file, and one of them now has every comment that does not say which post it was left on: ${shared.join('; ')}.`,
    );
  }
  return renamed;
}

/** `parsed` is the whole file, so a key this version does not know survives. */
interface RawCommentFile {
  readonly parsed: Record<string, unknown>;
  readonly post: string;
  readonly entries: readonly unknown[];
}

function commentFileAt(contentDir: string, name: string): RawCommentFile | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path.join(commentsDirectory(contentDir), name), 'utf8'));
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const entries = parsed['comments'] ?? [];
  if (!Array.isArray(entries)) return undefined;
  return { parsed, post: typeof parsed['post'] === 'string' ? parsed['post'] : '', entries };
}

function idOf(entry: unknown): string | undefined {
  const id = isRecord(entry) ? entry['id'] : undefined;
  return typeof id === 'string' ? id : undefined;
}

function postSentTo(entry: unknown, candidates: readonly Document[]): string | undefined {
  const id = idOf(entry);
  if (id === undefined || !isRecord(entry)) return undefined;
  const sources = [entry['url'], entry['origin']].filter((value) => typeof value === 'string');
  const isKeyFor = (permalink: string) =>
    sources.some((source) => webmentionKey(source, permalink) === id);
  const post =
    candidates.find(({ permalink }) => isKeyFor(permalink)) ??
    candidates.find(({ redirectFrom }) => redirectFrom?.some(isKeyFor));
  return post?.permalink;
}

/**
 * Write each post's entries to its own file, then remove the old one. Writes
 * nothing when a file already at one of the new names cannot be read.
 */
function moveCommentFile(
  contentDir: string,
  from: string,
  file: RawCommentFile,
  home: string,
  entriesOf: ReadonlyMap<string, readonly unknown[]>,
): boolean {
  const directory = commentsDirectory(contentDir);
  const targets = [...entriesOf].map(([permalink, entries]) => {
    const to = commentFileName(permalink);
    const there = to === from ? undefined : commentFileAt(contentDir, to);
    const unreadable =
      to !== from &&
      there === undefined &&
      readFileIfPresentSync(path.join(directory, to)) !== undefined;
    return { permalink, entries, to, there, unreadable };
  });
  if (targets.some(({ unreadable }) => unreadable)) return false;

  for (const { permalink, entries, to, there } of targets) {
    const comments = withoutRepeats(there?.entries ?? [], entries);
    const parsed = { ...(permalink === home ? file.parsed : {}), ...there?.parsed };
    writeFileAtomicallySync(
      path.join(directory, to),
      `${JSON.stringify({ ...parsed, post: permalink, comments }, null, 2)}\n`,
      { durable: true },
    );
  }
  if (targets.every(({ to }) => to !== from)) rmSync(path.join(directory, from), { force: true });
  return true;
}

function withoutRepeats(held: readonly unknown[], added: readonly unknown[]): unknown[] {
  const ids = new Set(held.map(idOf));
  const unnamed = new Set(held.filter((entry) => idOf(entry) === undefined).map(jsonOf));
  const isHeld = (entry: unknown) => {
    const id = idOf(entry);
    return id === undefined ? unnamed.has(jsonOf(entry)) : ids.has(id);
  };
  return [...held, ...added.filter((entry) => !isHeld(entry))];
}

function jsonOf(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * An email or address hash whose comment is in no file is dropped, but only once
 * every comment file has been read: a file that cannot be read may hold the
 * comment.
 */
function moveEmailsToTheirComments(records: Pick<CommentRecords, 'contentDir' | 'dataDir'>): void {
  const { contentDir, dataDir } = records;
  const names = commentFileNames(contentDir);
  let everyFileRead =
    names.length > 0 && names.length === jsonNamesIn(commentsDirectory(contentDir)).length;
  const holders = new Map<string, string[]>();
  for (const name of names) {
    const file = commentFileAt(contentDir, name);
    if (file === undefined) everyFileRead = false;
    for (const entry of file?.entries ?? []) {
      const id = idOf(entry);
      if (id !== undefined) holders.set(id, [...(holders.get(id) ?? []), name]);
    }
  }

  let dropped = 0;
  for (const name of jsonNamesIn(dataFolder(dataDir, COMMENT_EMAILS))) {
    const contacts = emailsAt(dataDir, name);
    if (contacts === undefined) continue;
    const away = new Map<string, Map<string, CommentContact>>();
    for (const [id, contact] of contacts) {
      const [home] = holders.get(id) ?? [];
      if (home === undefined || holders.get(id)?.includes(name)) continue;
      away.set(home, (away.get(home) ?? new Map<string, CommentContact>()).set(id, contact));
    }

    for (const [home, moving] of away) {
      const there = emailsAt(dataDir, home);
      if (there === undefined) continue;
      for (const [id, contact] of moving) {
        const held = there.get(id);
        there.set(id, held === undefined ? contact : mergedContact(held, contact));
        contacts.delete(id);
      }
      writeEmails(dataDir, home, there);
      writeEmails(dataDir, name, contacts);
    }

    const orphans = everyFileRead ? [...contacts.keys()].filter((id) => !holders.has(id)) : [];
    if (orphans.length === 0) continue;
    for (const id of orphans) contacts.delete(id);
    writeEmails(dataDir, name, contacts);
    dropped += orphans.length;
  }
  if (dropped > 0) {
    console.log(
      `Removed the emails and address hashes of ${String(dropped)} comment(s) that no comment file has.`,
    );
  }
}

function jsonNamesIn(directory: string): string[] {
  try {
    return readdirSync(directory).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
}

function emailsAt(dataDir: string, name: string): Map<string, CommentContact> | undefined {
  try {
    return contactsIn(dataPath(dataDir, COMMENT_EMAILS, name));
  } catch {
    return undefined;
  }
}

function writeEmails(
  dataDir: string,
  name: string,
  contacts: ReadonlyMap<string, CommentContact>,
): void {
  const file = dataPath(dataDir, COMMENT_EMAILS, name);
  if (contacts.size === 0) {
    rmSync(file, { force: true });
    return;
  }
  writeFileAtomicallySync(file, contactsJson(contacts), {
    mode: COMMENT_EMAILS_FILE_MODE,
    durable: true,
  });
}

interface Home {
  readonly permalink: string;
  /** False when `permalink` stands in for a post no document was found for. */
  readonly found: boolean;
  /** Every post an entry in the file may have been left on. */
  readonly candidates: readonly Document[];
  /** The permalinks of the posts visitors saw the same comments on. */
  readonly others: readonly string[];
}

function homeOf(documents: readonly Document[], name: string, post: string, now: Date): Home {
  const named = documents.find(({ permalink }) => commentFileName(permalink) === name);
  if (named !== undefined) {
    return { permalink: named.permalink, found: true, candidates: [], others: [] };
  }

  const slug = slugOfFileName(name);
  const served = documents.filter((document) => isServed(document, now));
  const owner =
    served.find((document) => document.permalink === post) ??
    documents.find((document) => document.permalink === post) ??
    served.find((document) => document.redirectFrom?.includes(post)) ??
    documents.find((document) => document.redirectFrom?.includes(post));
  const holding = documents
    .filter((document) => document.slug === slug)
    .sort(
      (a, b) =>
        Number(isServed(b, now)) - Number(isServed(a, now)) ||
        instantOf(b) - instantOf(a) ||
        (a.path < b.path ? 1 : -1),
    );
  const found = owner !== undefined;
  const candidates = found ? [owner, ...holding] : holding;
  const permalink = candidates.at(0)?.permalink ?? (post === '' ? `/${slug}/` : post);
  if (found && owner.slug !== slug) return { permalink, found, candidates, others: [] };

  const others = holding.filter((document) => isServed(document, now) || isGone(document, now));
  return {
    permalink,
    found,
    candidates,
    others: [...new Set(others.map((document) => document.permalink))].filter(
      (other) => other !== permalink,
    ),
  };
}

function instantOf(document: Document): number {
  const at = Date.parse(document.date ?? '');
  return Number.isNaN(at) ? Number.MIN_SAFE_INTEGER : at;
}

function slugOfFileName(name: string): string {
  const encoded = name.slice(0, -'.json'.length);
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

/** Read without the index, which boot has not brought up to date yet. */
function documentsOnDisk(
  contentDir: string,
  wikiBase: string | undefined,
): { documents: Document[]; unread: string[] } {
  const names: string[] = [];
  const unread: string[] = [];
  const visit = (directory: string): void => {
    let entries;
    try {
      entries = readdirSync(path.join(contentDir, directory), { withFileTypes: true });
    } catch {
      unread.push(directory);
      return;
    }
    for (const entry of entries) {
      const name = path.posix.join(directory, entry.name);
      if (entry.isDirectory() && isWalkableDirectory(entry.name)) visit(name);
      else if (entry.isFile() && isDocumentPath(name)) names.push(name);
    }
  };
  visit('.');

  const documents = names.sort().flatMap((name) => {
    try {
      const source = readFileSync(path.join(contentDir, name), 'utf8');
      return [parseDocument(source, { path: name, wikiBase })];
    } catch {
      unread.push(name);
      return [];
    }
  });
  return { documents, unread };
}
