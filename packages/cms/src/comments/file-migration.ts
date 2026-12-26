import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { isDocumentPath, isWalkableDirectory } from '../content/content-tree.ts';
import type { Document } from '../content/document.ts';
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
} from './records.ts';
import type { CommentContact, CommentRecords } from './records.ts';

/** What {@link migrateCommentFiles} needs besides the files. */
export interface MigrateCommentFilesOptions {
  /** The clock, which says which posts the site serves. */
  readonly now: Date;
  /** The first URL segment of the wiki, as the site has it. */
  readonly wikiBase?: string | undefined;
}

/**
 * Name every comment file after the permalink of the post it is on.
 *
 * A site that kept comments by slug has `hello.json` for every post whose slug
 * is `hello`. Each such file goes to the post it names, which is the one that
 * had the slug when a comment was last saved, since the entries do not say
 * which one they were left on. A file whose post is gone goes to the newest
 * post with its slug, or, with none, is named after the permalink it holds, so
 * the comments are still on that post if it comes back. A file already named so is not
 * touched, and nor is one that cannot be read, or whose emails cannot.
 *
 * The new comment file is written before the old one is removed, and the
 * emails follow the comments' ids once the comment files are in place, so a
 * boot stopped anywhere loses nothing and the next one finishes the job. A
 * file already at the new name keeps its entries and gains the others.
 *
 * Synchronous, like the other boot migrations, and run after them and before
 * anything else can be writing a comment. Returns how many files it renamed.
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
  const documents = misnamed.length === 0 ? [] : documentsOnDisk(contentDir, options.wikiBase);
  for (const { name, file } of misnamed) {
    if (emailsAt(dataDir, name) === undefined) continue;
    const { permalink, others } = homeOf(documents, name, file.post, options.now);
    try {
      if (!moveCommentFile(contentDir, name, file, permalink)) continue;
    } catch (error) {
      console.warn(`A comment file was not renamed: ${messageOf(error)}`);
      continue;
    }
    renamed += 1;
    if (others.length > 0 && file.entries.length > 0) {
      shared.push(`${permalink} has the comments it shared with ${others.join(' and ')}`);
    }
  }
  moveEmailsToTheirComments(records);

  if (renamed > 0) {
    console.log(`Renamed ${String(renamed)} comment file(s) after the permalink of their post.`);
  }
  if (shared.length > 0) {
    console.warn(
      `Posts with the same slug shared a comment file, and one of them now has all of it: ${shared.join('; ')}.`,
    );
  }
  return renamed;
}

/** A comment file's JSON as it is, so a key this version does not know survives. */
interface RawCommentFile {
  readonly parsed: Record<string, unknown>;
  readonly post: string;
  readonly entries: readonly unknown[];
}

/** A comment file, or `undefined` when it is not there or is not one. */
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

function moveCommentFile(
  contentDir: string,
  from: string,
  file: RawCommentFile,
  permalink: string,
): boolean {
  const to = commentFileName(permalink);
  const target = path.join(commentsDirectory(contentDir), to);
  const there = to === from ? undefined : commentFileAt(contentDir, to);
  if (to !== from && there === undefined && readFileIfPresentSync(target) !== undefined) {
    return false;
  }

  const held = there?.entries ?? [];
  const ids = new Set(held.map(idOf));
  const unnamed = new Set(held.filter((entry) => idOf(entry) === undefined).map(jsonOf));
  const added = file.entries.filter((entry) => {
    const id = idOf(entry);
    return id === undefined ? !unnamed.has(jsonOf(entry)) : !ids.has(id);
  });
  writeFileAtomicallySync(
    target,
    `${JSON.stringify({ ...file.parsed, ...there?.parsed, post: permalink, comments: [...held, ...added] }, null, 2)}\n`,
    { durable: true },
  );
  if (to !== from) rmSync(path.join(commentsDirectory(contentDir), from), { force: true });
  return true;
}

function jsonOf(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * Move each email to the private file of the post its comment is on. An email
 * whose comment is in no file stays where it is.
 */
function moveEmailsToTheirComments(records: Pick<CommentRecords, 'contentDir' | 'dataDir'>): void {
  const { contentDir, dataDir } = records;
  const holders = new Map<string, string[]>();
  for (const name of commentFileNames(contentDir)) {
    for (const entry of commentFileAt(contentDir, name)?.entries ?? []) {
      const id = idOf(entry);
      if (id !== undefined) holders.set(id, [...(holders.get(id) ?? []), name]);
    }
  }

  for (const name of privateFileNames(dataDir)) {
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
      writeEmails(dataDir, home, new Map([...moving, ...there]));
      for (const id of moving.keys()) contacts.delete(id);
      writeEmails(dataDir, name, contacts);
    }
  }
}

function privateFileNames(dataDir: string): string[] {
  try {
    return readdirSync(dataFolder(dataDir, COMMENT_EMAILS)).filter((name) =>
      name.endsWith('.json'),
    );
  } catch {
    return [];
  }
}

/** The emails in one private file, none when it is not there, `undefined` when it cannot be read. */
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

/** The post a comment file named by slug is on now, and the others that shared it. */
function homeOf(
  documents: readonly Document[],
  name: string,
  post: string,
  now: Date,
): { permalink: string; others: readonly string[] } {
  const named = documents.find(({ permalink }) => commentFileName(permalink) === name);
  if (named !== undefined) return { permalink: named.permalink, others: [] };

  const slug = slugOfFileName(name);
  const served = documents.filter((document) => isServed(document, now));
  const owner =
    served.find((document) => document.permalink === post) ??
    documents.find((document) => document.permalink === post) ??
    served.find((document) => document.redirectFrom?.includes(post));
  if (owner !== undefined && owner.slug !== slug) return { permalink: owner.permalink, others: [] };

  const holding = documents
    .filter((document) => document.slug === slug)
    .sort(
      (a, b) =>
        Number(isServed(b, now)) - Number(isServed(a, now)) ||
        instantOf(b) - instantOf(a) ||
        (a.path < b.path ? 1 : -1),
    );
  const home = owner ?? holding.at(0);
  if (home === undefined) return { permalink: post === '' ? `/${slug}/` : post, others: [] };
  const others = holding.filter((document) => isServed(document, now) || isGone(document, now));
  return {
    permalink: home.permalink,
    others: [...new Set(others.map(({ permalink }) => permalink))].filter(
      (permalink) => permalink !== home.permalink,
    ),
  };
}

function instantOf(document: Document): number {
  const at = Date.parse(document.date ?? '');
  return Number.isNaN(at) ? Number.MIN_SAFE_INTEGER : at;
}

/** The slug a file was named by: percent-encoded, which leaves an ASCII slug as it is. */
function slugOfFileName(name: string): string {
  const encoded = name.slice(0, -'.json'.length);
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

/** Every document as its file says it, read without the index, which boot has not brought up to date. */
function documentsOnDisk(contentDir: string, wikiBase: string | undefined): Document[] {
  return readdirSync(contentDir, { recursive: true, encoding: 'utf8' })
    .map((name) => name.split(path.sep).join('/'))
    .filter(
      (name) => isDocumentPath(name) && name.split('/').slice(0, -1).every(isWalkableDirectory),
    )
    .sort()
    .flatMap((name) => {
      try {
        const source = readFileSync(path.join(contentDir, ...name.split('/')), 'utf8');
        return [parseDocument(source, { path: name, wikiBase })];
      } catch {
        return [];
      }
    });
}
