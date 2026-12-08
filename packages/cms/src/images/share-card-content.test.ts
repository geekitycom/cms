import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { shareCardContent } from './share-card-content.ts';
import type { ShareCardPost } from './share-card-content.ts';

function post(overrides: Partial<ShareCardPost> = {}): ShareCardPost {
  return { title: '', html: '', extra: {}, ...overrides };
}

function words(count: number, from = 0): string {
  return Array.from({ length: count }, (_, index) => `w${String(from + index)}`).join(' ');
}

const REPOST = 'https://example.com/watch';

describe('shareCardContent words', () => {
  it('gives a titled post its title and its description', () => {
    const content = shareCardContent(
      post({
        title: 'On gardens',
        description: 'Why I dig.',
        html: '<p>The body starts here.</p>',
      }),
    );
    assert.equal(content.kicker, undefined);
    assert.deepEqual(content.words, { kind: 'titled', title: 'On gardens', text: 'Why I dig.' });
  });

  it('gives a titled post without a description its excerpt', () => {
    const content = shareCardContent(
      post({ title: 'On gardens', html: '<p>The body <em>starts</em> here.</p><p>More.</p>' }),
    );
    assert.deepEqual(content.words, {
      kind: 'titled',
      title: 'On gardens',
      text: 'The body starts here.',
    });
  });

  it('gives a titled post with no words under the title just its title', () => {
    const content = shareCardContent(post({ title: 'On gardens' }));
    assert.deepEqual(content.words, { kind: 'titled', title: 'On gardens' });
  });

  it('reads a post whose title is its opening words as a note', () => {
    const content = shareCardContent(
      post({ title: 'This article does a good job', html: '<p>This article does a good job.</p>' }),
    );
    assert.deepEqual(content.words, { kind: 'note', text: 'This article does a good job.' });
  });

  it('gives a note its first sentence', () => {
    const content = shareCardContent(
      post({
        html: '<p>This article does a good job at articulating why I hate the phrase &quot;AI Slop&quot; so much.</p>',
      }),
    );
    assert.deepEqual(content.words, {
      kind: 'note',
      text: 'This article does a good job at articulating why I hate the phrase "AI Slop" so much.',
    });
  });

  it('keeps whole sentences of a note until near thirty words', () => {
    const first = `${words(9)}.`;
    const second = `${words(24, 9)}!`;
    const third = `${words(5, 33)}.`;
    const content = shareCardContent(post({ html: `<p>${first} ${second}</p><p>${third}</p>` }));
    assert.deepEqual(content.words, { kind: 'note', text: `${first} ${second}` });
  });

  it('stops a note at a sentence end rather than run far past thirty words', () => {
    const first = `${words(10)}.`;
    const second = `${words(35, 10)}.`;
    const content = shareCardContent(post({ html: `<p>${first} ${second}</p>` }));
    assert.deepEqual(content.words, { kind: 'note', text: first });
  });

  it('cuts a note with no sentence end near thirty words at a word, with an ellipsis', () => {
    const content = shareCardContent(post({ html: `<p>${words(50)}, and on.</p>` }));
    assert.deepEqual(content.words, { kind: 'note', text: `${words(30)}…` });
  });

  it('reads a note across paragraphs and inline markup', () => {
    const content = shareCardContent(
      post({ html: '<p>One <a href="/x">two</a>.</p><p>Three.</p>' }),
    );
    assert.deepEqual(content.words, { kind: 'note', text: 'One two. Three.' });
  });

  it('gives a review its kind and rating, the item name and the first sentences', () => {
    const content = shareCardContent(
      post({
        title: 'Midnight in Siberia',
        html: `<p>For whatever reason, I've always been fascinated with Siberia. ${words(24)}.</p><p>${words(10)}.</p>`,
        extra: {
          item: { kind: 'book', name: 'Midnight in Siberia', by: 'David Greene' },
          rating: 4,
        },
      }),
    );
    assert.deepEqual(content.kicker, { label: 'Book review', rating: 4 });
    assert.deepEqual(content.words, {
      kind: 'titled',
      title: 'Midnight in Siberia',
      text: `For whatever reason, I've always been fascinated with Siberia. ${words(24)}.`,
    });
  });

  it('names each kind of review in its kicker', () => {
    const kickers = ['book', 'movie', 'tv', 'album', 'place', 'other'].map(
      (kind) => shareCardContent(post({ extra: { item: { kind, name: 'Thing' } } })).kicker,
    );
    assert.deepEqual(kickers, [
      { label: 'Book review' },
      { label: 'Movie review' },
      { label: 'TV show review' },
      { label: 'Album review' },
      { label: 'Place review' },
      { label: 'Review' },
    ]);
  });

  it('gives a review with no words its item name alone', () => {
    const content = shareCardContent(post({ extra: { item: { kind: 'movie', name: 'Heat' } } }));
    assert.deepEqual(content.words, { kind: 'titled', title: 'Heat' });
  });

  it('gives a titled repost its verb, its title and its description', () => {
    const content = shareCardContent(
      post({
        title: 'Dave Winer on Intelligent Machines with Leo Laporte',
        description: 'Dave Winer joins Leo Laporte on the Intelligent Machines podcast.',
        extra: { 'repost-of': { url: REPOST, name: 'They Call Me Baba' } },
      }),
    );
    assert.deepEqual(content.kicker, { label: 'Reposted' });
    assert.deepEqual(content.words, {
      kind: 'titled',
      title: 'Dave Winer on Intelligent Machines with Leo Laporte',
      text: 'Dave Winer joins Leo Laporte on the Intelligent Machines podcast.',
    });
  });

  it('gives an untitled like the cited page name and the post words', () => {
    const content = shareCardContent(
      post({
        html: '<p>So good.</p>',
        extra: { 'like-of': { url: REPOST, name: 'They Call Me Baba', text: 'An episode.' } },
      }),
    );
    assert.deepEqual(content.kicker, { label: 'Liked' });
    assert.deepEqual(content.words, {
      kind: 'titled',
      title: 'They Call Me Baba',
      text: 'So good.',
    });
  });

  it('gives an untitled bookmark of a named page with no words of its own the page text', () => {
    const content = shareCardContent(
      post({ extra: { 'bookmark-of': { url: REPOST, name: 'A page', text: 'What it says.' } } }),
    );
    assert.deepEqual(content.kicker, { label: 'Bookmarked' });
    assert.deepEqual(content.words, { kind: 'titled', title: 'A page', text: 'What it says.' });
  });

  it('gives an untitled repost of an unnamed page its first sentences', () => {
    const content = shareCardContent(
      post({ html: '<p>Worth a listen. Really.</p>', extra: { 'repost-of': REPOST } }),
    );
    assert.deepEqual(content.kicker, { label: 'Reposted' });
    assert.deepEqual(content.words, { kind: 'note', text: 'Worth a listen. Really.' });
  });

  it('names the cited host when a like says nothing at all', () => {
    const content = shareCardContent(post({ extra: { 'like-of': REPOST } }));
    assert.deepEqual(content.kicker, { label: 'Liked' });
    assert.deepEqual(content.words, { kind: 'titled', title: 'a page on example.com' });
  });

  it('gives a post with no words at all a label rather than nothing', () => {
    const content = shareCardContent(
      post({ extra: { photo: [{ url: '/uploads/a.jpg', alt: 'Waves at dusk' }] } }),
    );
    assert.deepEqual(content.words, { kind: 'note', text: 'Waves at dusk' });
  });
});

describe('shareCardContent picture', () => {
  const body = '<p><img src="/uploads/2026/12/body.jpg" alt=""></p><p>Words.</p>';
  const review = { kind: 'book', name: 'A Book', photo: '/uploads/covers/book.jpg' };
  const cited = { url: REPOST, photo: { url: '/uploads/cited/0123abcd.jpg', kind: 'thumbnail' } };

  it('is the first post photo on the site', () => {
    const content = shareCardContent(
      post({
        html: body,
        extra: {
          photo: ['https://cdn.example.com/remote.jpg', '/uploads/2026/12/mine.jpg'],
          item: review,
          'repost-of': cited,
        },
      }),
    );
    assert.equal(content.picture, '/uploads/2026/12/mine.jpg');
  });

  it('is the review item photo when the post has no photo on the site', () => {
    const content = shareCardContent(
      post({
        html: body,
        extra: { photo: 'https://cdn.example.com/remote.jpg', item: review, 'repost-of': cited },
      }),
    );
    assert.equal(content.picture, '/uploads/covers/book.jpg');
  });

  it('is the cited copy of the cited page picture next', () => {
    const content = shareCardContent(
      post({
        html: body,
        extra: {
          item: { ...review, photo: 'https://covers.example.com/book.jpg' },
          'repost-of': cited,
        },
      }),
    );
    assert.equal(content.picture, '/uploads/cited/0123abcd.jpg');
  });

  it('is the picture of the page a reply cites', () => {
    const content = shareCardContent(post({ inReplyTo: cited }));
    assert.equal(content.picture, '/uploads/cited/0123abcd.jpg');
  });

  it('is the first image on the site in the rendered body last', () => {
    const content = shareCardContent(
      post({
        html: `<p><img src="https://elsewhere.example/x.png"></p>${body}<p><img src="/uploads/later.jpg"></p>`,
        extra: {
          'repost-of': { url: REPOST, photo: 'https://img.youtube.com/vi/x/maxresdefault.jpg' },
        },
      }),
    );
    assert.equal(content.picture, '/uploads/2026/12/body.jpg');
  });

  it('decodes a body image path as the file is named on disk', () => {
    const content = shareCardContent(post({ html: '<img src="/uploads/my%20photo.jpg" alt="">' }));
    assert.equal(content.picture, '/uploads/my photo.jpg');
  });

  it('skips a derived variant, which is no upload of its own', () => {
    const content = shareCardContent(post({ html: '<img src="/uploads/_/a-640.webp" alt="">' }));
    assert.equal(content.picture, undefined);
  });

  it('is absent when nothing on the site is a picture', () => {
    const content = shareCardContent(
      post({
        html: '<p><img src="https://elsewhere.example/x.png"> Words.</p>',
        extra: { photo: 'https://cdn.example.com/remote.jpg' },
      }),
    );
    assert.equal(content.picture, undefined);
  });
});
