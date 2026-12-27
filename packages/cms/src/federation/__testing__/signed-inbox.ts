/** A booted site whose inbox accounts on two remote servers deliver to, signed. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, beforeEach } from 'node:test';

import { exportJwk, importJwk, signRequest } from '@fedify/fedify';
import { CryptographicKey, Endpoints, Person } from '@fedify/vocab';

import { sandbox } from '../../admin/__testing__/harness.ts';
import { writeUsers } from '../../admin/__testing__/users.ts';
import { writeSiteSettings } from '../../__testing__/site-settings.ts';
import { readComments } from '../../comments/records.ts';
import type { FederationOverrides } from '../../config.ts';
import type { Cms } from '../../index.ts';
import { createMemoryMailProvider } from '../../mail/memory.ts';
import type { MemoryMailProvider } from '../../mail/memory.ts';
import type { FediverseReplyRule } from '../../site/fediverse-replies.ts';
import { DEFAULT_SITE_SETTINGS } from '../../site/settings.ts';
import { testKeyPair } from './keys.ts';

export const BASE = 'https://blog.example';
export const USER = 'blog';
export const ACTOR = `${BASE}/author/${USER}/`;
export const PERMALINK = '/2026/09/hello-world/';
export const POST = `${BASE}${PERMALINK}`;
export const AS = 'https://www.w3.org/ns/activitystreams';
export const PUBLIC = `${AS}#Public`;

export interface Peer {
  readonly id: string;
  readonly key: number;
}
/** Ada and Mal share a server; Eve is on another. */
export const ADA: Peer = { id: 'https://remote.example/users/ada', key: 1 };
export const EVE: Peer = { id: 'https://elsewhere.example/users/eve', key: 2 };
export const MAL: Peer = { id: 'https://remote.example/users/mal', key: 2 };
const PEERS = [ADA, EVE, MAL];

type Json = Record<string, unknown>;
export interface Site {
  cms: Cms;
  contentDir: string;
  dataDir: string;
  clock: { at: Date };
  provider: MemoryMailProvider;
  federation?: FederationOverrides | undefined;
  /** What the site answered the last delivery. */
  lastAnswer?: Response;
}

/** What each remote URL answers besides the actors; anything missing is a 404. */
export const web: Record<string, unknown> = {};
export const requested: string[] = [];

/** Everything the site has posted to a remote inbox during the test. */
export const posted: { readonly url: string; readonly type: unknown }[] = [];

/** Fedify reads the actor for its key and again for the key's owner. */
export const VERIFYING_READS = 2;
const redirects = new Map<string, { to: string; ownReads: number }>();

/**
 * What answers a GET of a URL until the next test. `undefined` leaves it to the
 * actors and `web`.
 */
export const answers = new Map<
  string,
  () => Response | undefined | Promise<Response | undefined>
>();

/** A second URL on the peer's own server that serves the same document under the same id. */
export function profileDocument(one: Peer): string {
  return `${one.id}.json`;
}

export function redirectActor(from: Peer, to: string, ownReads = 0): void {
  redirects.set(from.id, { to, ownReads });
}

const box = sandbox();
const original = globalThis.fetch;

export function useSignedInbox(): void {
  beforeEach(() => {
    posted.length = 0;
    redirects.clear();
    answers.clear();
  });
  before(async () => {
    const actors = new Map<string, unknown>();
    for (const one of PEERS) {
      const pair = await testKeyPair(one.key);
      const person = new Person({
        id: new URL(one.id),
        preferredUsername: one.id.split('/').pop() ?? '',
        inbox: new URL(`${one.id}/inbox`),
        endpoints: new Endpoints({ sharedInbox: new URL('/inbox', one.id) }),
        publicKey: new CryptographicKey({
          id: new URL(`${one.id}#main-key`),
          owner: new URL(one.id),
          publicKey: await importJwk(await exportJwk(pair.publicKey), 'public'),
        }),
      });
      const document = await person.toJsonLd();
      actors.set(one.id, document);
      actors.set(profileDocument(one), document);
    }
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = request.url.replace(/#.*$/, '');
      if (!new URL(url).hostname.endsWith('.example')) return await original(input, init);
      if (request.method === 'POST') {
        posted.push({ url, type: ((await request.json()) as Json)['type'] });
        return new Response('', { status: 202 });
      }
      requested.push(url);
      const redirect = redirects.get(url);
      if (redirect !== undefined && redirect.ownReads-- <= 0) {
        return new Response(null, { status: 302, headers: { location: redirect.to } });
      }
      const answer = await answers.get(url)?.();
      if (answer !== undefined) return answer;
      const body = actors.get(url) ?? web[url];
      if (body === undefined) return new Response('Not found.', { status: 404 });
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/activity+json' },
      });
    }) as typeof fetch;
  });
  after(async () => {
    globalThis.fetch = original;
    await box.cleanup();
  });
}

export function postFile(title: string, permalink: string, extra = ''): string {
  return `---\ntitle: ${title}\ndate: '2026-09-19T09:00:00Z'\npermalink: ${permalink}\n${extra}---\n\nWords of ${title}.\n`;
}

export async function addPost(contentDir: string, name: string, body: string): Promise<void> {
  const file = path.join(contentDir, 'posts', name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body, 'utf8');
}

export async function site(
  rule: FediverseReplyRule = 'known',
  at = new Date('2026-09-20T12:00:00Z'),
  federation?: FederationOverrides,
): Promise<Site> {
  const contentDir = await box.dir('geekity-signed-inbox-content-');
  const dataDir = await box.dir('geekity-signed-inbox-data-');
  await addPost(contentDir, '2026-09-19-hello-world.md', postFile('Hello world', PERMALINK));
  await setRule(contentDir, rule);
  writeUsers(dataDir, [{ username: USER, email: 'blog@example.com' }]);
  const provider = createMemoryMailProvider();
  return await boot({ contentDir, dataDir, clock: { at }, provider, federation });
}

export async function setRule(contentDir: string, rule: FediverseReplyRule): Promise<void> {
  await writeSiteSettings({
    contentDir,
    settings: {
      ...DEFAULT_SITE_SETTINGS,
      title: 'A Site',
      base_url: BASE,
      author: USER,
      fediverse_replies: rule,
    },
  });
}

async function boot(dirs: Omit<Site, 'cms'>): Promise<Site> {
  const cms = await box.open(
    {
      contentDir: dirs.contentDir,
      dataDir: dirs.dataDir,
      baseUrl: BASE,
      port: 0,
      now: () => dirs.clock.at,
      hostLookup: () => Promise.resolve(['203.0.113.20']),
      federation: { queue: null, allowPrivateAddress: true, ...dirs.federation },
      mail: {
        provider: dirs.provider,
        backoffMs: () => 0,
        logger: { info: () => {}, warn: () => {} },
      },
    },
    { actorKeys: [USER] },
  );
  return { ...dirs, cms };
}

/** Boot the site again, after `edit` has changed its files. */
export async function restart(box: Site, edit?: () => Promise<void>): Promise<Site> {
  await box.cms.close();
  await edit?.();
  return await boot(box);
}

/** Serve the site, on a port the system picks, so the work it does on start has run. */
export async function serve(box: Site): Promise<void> {
  const { port } = await box.cms.serve();
  assert.ok(port > 0);
}

/** Serve the site and wait until it has decided every reply and quote that waited for its start. */
export async function serveDecided(box: Site): Promise<void> {
  await serve(box);
  // Decisions are made one at a time, so this one is made after those of the start.
  await deliver(box, MAL, activity(MAL, 'Delete', { id: noteId(MAL, 0), type: 'Tombstone' }));
}

/** Deliver one activity to the user's inbox, signed by `from`; the status it was answered with. */
export async function send(box: Site, from: Peer, activity: Json): Promise<number> {
  const request = new Request(`${ACTOR}inbox/`, {
    method: 'POST',
    headers: { 'content-type': 'application/activity+json' },
    body: JSON.stringify({ '@context': AS, actor: from.id, ...activity }),
  });
  const { privateKey } = await testKeyPair(from.key);
  const signed = await signRequest(request, privateKey, new URL(`${from.id}#main-key`));
  const response = await box.cms.app.request(signed);
  box.lastAnswer = response;
  await box.cms.actorProfiles.settled();
  await box.cms.notifications.settled();
  await box.cms.mail.settled();
  return response.status;
}

export async function deliver(box: Site, from: Peer, activity: Json): Promise<void> {
  const status = await send(box, from, activity);
  assert.equal(status, 202, 'the inbox took it');
}

export function noteId(from: Peer, n: number): string {
  return `${from.id}/statuses/${String(n)}`;
}

export function note(from: Peer, n: number, text: string, extra: Json = {}): Json {
  return {
    id: noteId(from, n),
    type: 'Note',
    attributedTo: from.id,
    inReplyTo: POST,
    content: `<p>${text}</p>`,
    published: '2026-09-20T11:00:00Z',
    to: [PUBLIC],
    ...extra,
  };
}

let serial = 0;
export function activity(from: Peer, type: string, object: unknown, extra: Json = {}): Json {
  serial += 1;
  return { id: `${from.id}/activities/${String(serial)}`, type, object, to: [PUBLIC], ...extra };
}

export async function reply(
  box: Site,
  from: Peer,
  n: number,
  text: string,
  extra: Json = {},
): Promise<void> {
  await deliver(box, from, activity(from, 'Create', note(from, n, text, extra)));
}

const QUOTE_CONTEXT = [
  AS,
  {
    QuoteRequest: 'https://w3id.org/fep/044f#QuoteRequest',
    quote: { '@id': 'https://w3id.org/fep/044f#quote', '@type': '@id' },
  },
];

/**
 * Ask to quote the post, or `about`, in note `n`. The request carries the note unless
 * `instrument` replaces it.
 */
export async function requestQuote(
  box: Site,
  from: Peer,
  n: number,
  instrument: unknown = note(from, n, 'A quote.', { inReplyTo: undefined, quote: POST }),
  about = POST,
): Promise<void> {
  await deliver(box, from, {
    '@context': QUOTE_CONTEXT,
    id: `${from.id}/quote_requests/${String(n)}`,
    type: 'QuoteRequest',
    object: about,
    instrument,
  });
}

/** Deliver note `n`, which quotes the post and answers nothing unless `extra` says so. */
export async function quote(
  box: Site,
  from: Peer,
  n: number,
  text: string,
  extra: Json = {},
): Promise<void> {
  const said = note(from, n, text, { inReplyTo: undefined, quote: POST, ...extra });
  await deliver(box, from, {
    ...activity(from, 'Create', said, 'to' in extra ? { to: extra['to'] } : {}),
    '@context': QUOTE_CONTEXT,
  });
}

/** Deliver an edit of note `n`. An edit of a quote names the post in `extra`. */
export async function edit(
  box: Site,
  from: Peer,
  n: number,
  text: string,
  extra: Json = {},
): Promise<void> {
  const said = note(from, n, text, { updated: '2026-09-20T11:30:00Z', ...extra });
  await deliver(box, from, { ...activity(from, 'Update', said), '@context': QUOTE_CONTEXT });
}

/** Deliver an edit that addresses note `n` to its author's followers alone. */
export async function editPrivately(
  box: Site,
  from: Peer,
  n: number,
  extra: Json = {},
): Promise<void> {
  const to = [`${from.id}/followers`];
  const said = note(from, n, 'Not for the public.', { to, ...extra });
  await deliver(box, from, activity(from, 'Update', said, { to }));
}

export async function follow(box: Site, from: Peer): Promise<void> {
  await deliver(box, from, activity(from, 'Follow', ACTOR));
}

export async function get(box: Site, url: string): Promise<string> {
  const response = await box.cms.app.request(url);
  assert.equal(response.status, 200, url);
  return await response.text();
}

export async function page(box: Site): Promise<string> {
  return await get(box, PERMALINK);
}

export function comments(box: Site) {
  return readComments(box.cms.config, PERMALINK);
}

export function logged(box: Site, id: string) {
  return box.cms.admin
    .listActivitiesAbout([id])
    .filter((row) => row.activityType === 'Create' && row.objectId === id);
}

/** What each address that prints the conversation says about the post, one string each. */
export async function outputs(box: Site): Promise<string[]> {
  const urls = [PERMALINK, `${PERMALINK}index.md`, `${PERMALINK}index.gmi`];
  return await Promise.all(
    [...urls, `${PERMALINK}feed/`, '/comments/feed/'].map((url) => get(box, url)),
  );
}

/** Follow one of the links of the newest waiting-for-review notice, as a moderator does. */
export async function moderate(box: Site, action: string, about: string): Promise<number> {
  const message = box.provider.sent.filter((one) => one.text.includes(about)).at(-1);
  const link = (message?.text.match(/https:\/\/blog\.example\/_geekity\/\S+/g) ?? []).find(
    (one) => new URL(one).searchParams.get('action') === action,
  );
  assert.ok(link !== undefined, `no ${action} link about ${about}`);
  const url = new URL(link);
  const response = await box.cms.app.request(url.pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: url.searchParams.toString(),
  });
  await box.cms.notifications.settled();
  await box.cms.mail.settled();
  return response.status;
}

export function serveNote(body: Json, items: readonly unknown[]): void {
  const id = String(body['id']);
  web[id] = { '@context': AS, ...body, replies: `${id}/replies` };
  web[`${id}/replies`] = {
    '@context': AS,
    id: `${id}/replies`,
    type: 'Collection',
    items,
  };
}

/** How many reads of the index `task` makes, through the methods `counted` matches. */
export async function reads(
  box: Site,
  task: () => Promise<unknown>,
  counted = /^(get|list|find|search|has|reply)/,
): Promise<number> {
  const { admin } = box.cms;
  let count = 0;
  const undo: (() => void)[] = [];
  for (const [name, method] of Object.entries(admin) as [keyof typeof admin, unknown][]) {
    if (typeof method !== 'function' || !counted.test(name)) continue;
    const counting = (...args: unknown[]): unknown => {
      count += 1;
      return (method as (...args: unknown[]) => unknown).apply(admin, args);
    };
    Object.assign(admin, { [name]: counting });
    undo.push(() => Object.assign(admin, { [name]: method }));
  }
  await task();
  for (const put of undo) put();
  return count;
}
