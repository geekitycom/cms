import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { exportJwk, importJwk } from '@fedify/fedify';
import { CryptographicKey, Endpoints, Person } from '@fedify/vocab';

import { testKeyPair } from './__testing__/keys.ts';
import {
  ACTOR,
  AS,
  EVE,
  POST,
  USER,
  activity,
  deliver,
  follow,
  page,
  reply,
  requested,
  restart,
  site,
  useSignedInbox,
  web,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { MAXIMUM_NAME_LENGTH, PROFILE_MAX_AGE_MS } from './profiles.ts';
import { readFollowers, removeFollower } from './records.ts';

useSignedInbox();

interface Published {
  readonly name?: string;
  readonly preferredUsername?: string;
  readonly inbox?: string;
  readonly sharedInbox?: string;
}

/** Serve the actor document of an account on remote.example, in place of any it had. */
async function publish(id: string, fields: Published = {}): Promise<Peer> {
  const { publicKey } = await testKeyPair(1);
  const { name, preferredUsername = 'named', inbox = `${id}/inbox`, sharedInbox } = fields;
  web[id] = await new Person({
    id: new URL(id),
    preferredUsername,
    ...(name === undefined ? {} : { name }),
    inbox: new URL(inbox),
    ...(sharedInbox === undefined
      ? {}
      : { endpoints: new Endpoints({ sharedInbox: new URL(sharedInbox) }) }),
    publicKey: new CryptographicKey({
      id: new URL(`${id}#main-key`),
      owner: new URL(id),
      publicKey: await importJwk(await exportJwk(publicKey), 'public'),
    }),
  }).toJsonLd();
  return { id, key: 1 };
}

let serial = 0;
function newId(): string {
  serial += 1;
  return `https://remote.example/users/named${String(serial)}`;
}

function recordOf(box: Site, from: Peer) {
  const follower = readFollowers(box.contentDir, USER).find((one) => one.actorId === from.id);
  return follower === undefined
    ? undefined
    : { name: follower.name, inbox: follower.inboxId, sharedInbox: follower.sharedInboxId };
}

async function update(box: Site, from: Peer, name: string): Promise<void> {
  const object = { id: from.id, type: 'Person', name };
  await deliver(box, from, activity(from, 'Update', object, { '@context': AS }));
}

function passes(box: Site, ms: number): void {
  box.clock.at = new Date(box.clock.at.getTime() + ms);
}

describe('a follower whose server publishes a new name and inbox', () => {
  const MOVED = {
    name: 'Ada, Countess of Lovelace',
    inbox: 'https://remote.example/moved/inbox',
    sharedInbox: 'https://remote.example/moved',
  };

  async function followedThenMoved(): Promise<{ box: Site; from: Peer }> {
    const id = newId();
    const from = await publish(id, { name: 'Ada' });
    const box = await site();
    await follow(box, from);
    assert.deepEqual(recordOf(box, from), { name: 'Ada', inbox: `${id}/inbox`, sharedInbox: null });
    await publish(id, MOVED);
    return { box, from };
  }

  it('is refreshed by the Update it sends, in the file and the index', async () => {
    const { box, from } = await followedThenMoved();
    const [before] = readFollowers(box.contentDir, USER);
    passes(box, 1000);
    await update(box, from, MOVED.name);

    assert.deepEqual(recordOf(box, from), MOVED);
    const indexed = box.cms.admin.getFollower(USER, from.id);
    assert.equal(indexed?.inboxId, MOVED.inbox);
    assert.equal(indexed.followedAt, before?.followedAt, 'the follow keeps its time');
  });

  it('is refreshed by the sweep once its record is a week old, and not before', async () => {
    const { box, from } = await followedThenMoved();
    await box.cms.actorProfiles.sweep();
    assert.equal(recordOf(box, from)?.name, 'Ada');

    passes(box, PROFILE_MAX_AGE_MS + 1000);
    await box.cms.actorProfiles.sweep();
    assert.deepEqual(recordOf(box, from), MOVED);

    requested.length = 0;
    await box.cms.actorProfiles.sweep();
    assert.ok(!requested.includes(from.id), 'the next sweep leaves it alone for another week');
  });

  it('is not made a follower again when it left while its document was read', async () => {
    const { box, from } = await followedThenMoved();
    const { admin, config } = box.cms;
    const records = { admin, contentDir: config.contentDir, dataDir: config.dataDir };
    const listed = admin.listFollowers();
    admin.listFollowers = () => listed;
    await removeFollower(records, USER, from.id);
    await update(box, from, MOVED.name);

    assert.equal(recordOf(box, from), undefined);
    assert.equal(admin.getFollower(USER, from.id), undefined);
  });
});

describe('an Update of an account that does not follow', () => {
  it('refreshes the stored profile of one the site knows', async () => {
    const id = newId();
    const from = await publish(id, { name: 'Before' });
    const box = await site();
    await deliver(box, from, activity(from, 'Like', POST));
    await publish(id, { name: 'After' });
    await update(box, from, 'After');
    assert.equal(box.cms.admin.getActorProfile(id)?.name, 'After');
  });

  it('stores nothing about one it does not know', async () => {
    const from = await publish(newId(), { name: 'Nobody here' });
    const box = await site();
    await update(box, from, 'Nobody here');
    assert.equal(box.cms.admin.getActorProfile(from.id), undefined);
  });

  it('refreshes nobody when it names another account', async () => {
    const id = newId();
    const from = await publish(id, { name: 'Before' });
    const box = await site();
    await follow(box, from);
    await publish(id, { name: 'After' });
    await deliver(box, EVE, activity(EVE, 'Update', { id, type: 'Person', name: 'After' }));
    assert.equal(recordOf(box, from)?.name, 'Before');
  });
});

describe('the name and handle of a remote account', () => {
  async function heard(fields: Published) {
    const from = await publish(newId(), fields);
    const box = await site('show');
    await follow(box, from);
    await reply(box, from, 1, 'Hello.');
    const follower = box.cms.admin.getFollower(USER, from.id);
    assert.ok(follower !== undefined, 'the account follows');
    return { box, from, name: follower.name, handle: follower.handle };
  }

  function authors(html: string): string[] {
    return [...html.matchAll(/<b class="fn p-name">(.*?)<\/b>/gs)].map((match) =>
      (match[1] ?? '').replace(/<[^>]*>/g, '').trim(),
    );
  }

  it('are kept and shown as published when they are ordinary', async () => {
    const { box, name, handle } = await heard({ name: 'Zoë 🧑‍🚀 Lovelace' });
    assert.equal(name, 'Zoë 🧑‍🚀 Lovelace');
    assert.equal(handle, '@named@remote.example');
    assert.deepEqual(authors(await page(box)), ['Zoë 🧑‍🚀 Lovelace']);
  });

  it('keeps a username of letters of any script, digits, dots, dashes and underscores', async () => {
    const { handle } = await heard({ preferredUsername: 'zoë.l-1_x' });
    assert.equal(handle, '@zoë.l-1_x@remote.example');
  });

  it('cuts a long name, and never inside a character', async () => {
    const { name } = await heard({ name: '𝒜'.repeat(5000) });
    assert.equal(name, '𝒜'.repeat(MAXIMUM_NAME_LENGTH));
  });

  it('drops control and direction characters from a name', async () => {
    const { name } = await heard({ name: 'Ada\u202e\u0007\u001b\n Love\u2066lace' });
    assert.equal(name, 'Ada Lovelace');
  });

  for (const [what, preferredUsername] of [
    ['holding an @', 'ada@elsewhere.example'],
    ['holding a direction character', 'ada\u202e'],
    ['of thousands of characters', 'u'.repeat(5000)],
  ] as const) {
    it(`gives no handle for a username ${what}`, async () => {
      assert.equal((await heard({ preferredUsername })).handle, null);
    });
  }

  for (const [what, blank] of [
    ['empty', ''],
    ['of spaces', '   '],
    ['of invisible characters', '\u200e\u200b'],
  ] as const) {
    it(`shows the handle for a name ${what}, also after a restart`, async () => {
      const { box, from, name } = await heard({ name: blank });
      assert.equal(name, null);
      assert.deepEqual(authors(await page(box)), ['@named@remote.example']);
      const again = await restart(box);
      assert.equal(again.cms.admin.getFollower(USER, from.id)?.name, null);
    });
  }
});

describe('a collection cursor', () => {
  for (const collection of ['followers', 'outbox']) {
    for (const cursor of ['nonsense', '1000000', '9'.repeat(20)]) {
      it(`of ${cursor} on the ${collection} answers 200`, async () => {
        const box = await site();
        const response = await box.cms.app.request(`${ACTOR}${collection}/?cursor=${cursor}`, {
          headers: { accept: 'application/activity+json' },
        });
        assert.equal(response.status, 200);
      });
    }
  }
});
