import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { listUsers, setUserNotification, setUserNotificationMode } from '../site/users.ts';
import {
  ACTOR,
  ADA,
  AS,
  EVE,
  POST,
  VERIFYING_READS,
  activity,
  deliver,
  follow,
  noteId,
  page,
  posted,
  profileDocument,
  redirectActor,
  reply,
  site,
  useSignedInbox,
} from './__testing__/signed-inbox.ts';
import type { Peer, Site } from './__testing__/signed-inbox.ts';
import { PROFILE_MAX_AGE_MS } from './profiles.ts';
import { readQuoteAuthorizations } from './quotes.ts';
import { readFollowers } from './records.ts';

useSignedInbox();

const EVE_HANDLE = '@eve@elsewhere.example';

function followersOf(box: Site): string[] {
  return readFollowers(box.contentDir, 'blog').map((one) => one.actorId);
}

function approvalsOf(box: Site): string[][] {
  return readQuoteAuthorizations(box.contentDir, 'blog').map((one) => [one.actor, one.quote]);
}

async function requestQuote(box: Site, from: Peer, quote: string): Promise<void> {
  await deliver(
    box,
    from,
    activity(from, 'QuoteRequest', POST, {
      '@context': [AS, { QuoteRequest: 'https://w3id.org/fep/044f#QuoteRequest' }],
      instrument: quote,
    }),
  );
}

async function mailReactionsAtOnce(box: Site): Promise<void> {
  const [user] = listUsers(box.dataDir);
  assert.ok(user !== undefined);
  const setting = { dataDir: box.dataDir, userId: user.id, event: 'reactions' };
  await setUserNotification({ ...setting, on: true });
  await setUserNotificationMode({ ...setting, mode: 'immediately' });
}

describe('a sender whose actor URL leads to another account after the signature is checked', () => {
  it('does not make a follower of either account, and is sent no Accept', async () => {
    const box = await site();
    redirectActor(EVE, ADA.id, VERIFYING_READS);
    await follow(box, EVE);
    assert.deepEqual(followersOf(box), []);
    assert.deepEqual(posted, []);
  });

  it('is given no quote approval, and no answer goes to the other account', async () => {
    const box = await site();
    redirectActor(EVE, ADA.id, VERIFYING_READS);
    await requestQuote(box, EVE, noteId(ADA, 1));
    assert.deepEqual(approvalsOf(box), []);
    assert.deepEqual(posted, []);
  });

  it('is not named after the other account in the profile cache or on the page', async () => {
    const box = await site('show');
    redirectActor(EVE, ADA.id, VERIFYING_READS);
    await reply(box, EVE, 1, 'Words from Eve.');
    assert.equal(box.cms.admin.getActorProfile(EVE.id), undefined);
    const html = await page(box);
    assert.ok(html.includes('Words from Eve.'));
    assert.ok(!html.includes('@ada@remote.example'));
  });

  it('is not named after the other account in the notice of a like', async () => {
    const box = await site();
    await mailReactionsAtOnce(box);
    redirectActor(EVE, ADA.id, VERIFYING_READS);
    await deliver(box, EVE, activity(EVE, 'Like', POST));
    const [message] = box.provider.sent;
    assert.ok(message !== undefined, 'the notice went');
    assert.match(message.subject, /\beve\b/);
    assert.ok(!message.text.includes('ada'), message.text);
  });

  it('keeps the profile it was stored with when the sweep reads it again', async () => {
    const box = await site();
    await deliver(box, EVE, activity(EVE, 'Like', POST));
    assert.equal(box.cms.admin.getActorProfile(EVE.id)?.handle, EVE_HANDLE);

    box.clock.at = new Date(box.clock.at.getTime() + PROFILE_MAX_AGE_MS + 1000);
    redirectActor(EVE, ADA.id);
    await box.cms.actorProfiles.sweep();

    assert.equal(box.cms.admin.getActorProfile(EVE.id)?.handle, EVE_HANDLE);
  });
});

describe('a sender whose actor URL redirects to its own document', () => {
  it('becomes a follower and is sent the Accept', async () => {
    const box = await site();
    redirectActor(EVE, profileDocument(EVE));
    await deliver(box, EVE, activity(EVE, 'Follow', ACTOR));
    assert.deepEqual(followersOf(box), [EVE.id]);
    assert.deepEqual(
      posted.map((one) => one.type),
      ['Accept'],
    );
  });

  it('has its quote approved', async () => {
    const box = await site();
    redirectActor(EVE, profileDocument(EVE));
    await requestQuote(box, EVE, noteId(EVE, 1));
    assert.deepEqual(approvalsOf(box), [[EVE.id, noteId(EVE, 1)]]);
  });

  it('has its profile stored', async () => {
    const box = await site();
    redirectActor(EVE, profileDocument(EVE));
    await deliver(box, EVE, activity(EVE, 'Like', POST));
    assert.equal(box.cms.admin.getActorProfile(EVE.id)?.handle, EVE_HANDLE);
  });
});
