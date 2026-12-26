import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { SITE } from '../site/namespace.ts';
import {
  ADA,
  BASE,
  MAL,
  PUBLIC,
  addPost,
  noteId,
  postFile,
  profileDocument,
  redirectActor,
  restart,
  site,
  useSignedInbox,
  web,
} from './__testing__/signed-inbox.ts';
import { citingActivity, repliedTo } from './citations.ts';
import { citedPostReader } from './cited-post.ts';

useSignedInbox();

const NOTE = noteId(MAL, 1);

async function citing() {
  web[NOTE] = {
    '@context': 'https://www.w3.org/ns/activitystreams',
    id: NOTE,
    type: 'Note',
    attributedTo: MAL.id,
    content: '<p>Words of Mal.</p>',
    to: [PUBLIC],
  };
  const booted = await site();
  const { cms } = await restart(booted, async () => {
    await addPost(booted.contentDir, 'like.md', postFile('A like', '/like/', `like-of: ${NOTE}\n`));
    await addPost(
      booted.contentDir,
      'reply.md',
      postFile('A reply', '/reply/', `in-reply-to: ${NOTE}\n`),
    );
  });
  const context = cms.federation.createContext(new URL(BASE), {
    ...cms,
    site: await cms.settings.values(SITE),
    cited: () => undefined,
  });
  const post = (permalink: string) => {
    const found = cms.store.getByPermalink(permalink);
    assert.ok(found !== undefined, permalink);
    return found;
  };
  return {
    likeGoesTo: async () => (await citingActivity(context, post('/like/')))?.author?.id?.href,
    likes: async () => (await citingActivity(context, post('/like/')))?.activity.objectId?.href,
    replyGoesTo: async () => (await repliedTo(context, post('/reply/')))?.author?.id?.href,
    named: async () =>
      (await citedPostReader(() => Promise.resolve(context))(NOTE, AbortSignal.timeout(5000)))
        ?.author?.handle,
  };
}

describe('the author of a page a post cites', () => {
  it('is the account the page is attributed to', async () => {
    const cited = await citing();
    redirectActor(MAL, profileDocument(MAL));
    assert.equal(await cited.likeGoesTo(), MAL.id);
    assert.equal(await cited.replyGoesTo(), MAL.id);
    assert.equal(await cited.named(), 'mal@remote.example');
  });

  it('is nobody when that account’s URL answers with another account’s document', async () => {
    const cited = await citing();
    redirectActor(MAL, ADA.id);
    assert.equal(await cited.likeGoesTo(), undefined);
    assert.equal(await cited.likes(), NOTE, 'the like itself still goes out');
    assert.equal(await cited.replyGoesTo(), undefined);
    assert.equal(await cited.named(), undefined);
  });
});
