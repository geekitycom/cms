import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  MENTION_EXCERPT_CHARACTERS,
  RESPONSE_EXCERPT_CHARACTERS,
  mentionExcerpt,
} from './mention-excerpt.ts';

const POST = 'https://blog.example/2026/12/hello/';
const isPost = (href: string): boolean => href === POST;
const excerpt = (html: string): string | undefined => mentionExcerpt(html, isPost);

describe('what a mention says about a post', () => {
  it('is the paragraph that links to the post, not the first one', () => {
    assert.equal(
      excerpt(
        `<p>I went for a walk.</p><p>Then I read <a href="${POST}">a fine post</a> about feeds.</p>`,
      ),
      'Then I read a fine post about feeds. …',
    );
  });

  it('passes over a link that stands alone and a quotation of the post', () => {
    assert.equal(
      excerpt(
        `\n  <a href="${POST}">\n blog.example\n Hello</a>\n <blockquote><p>The post said this.</p></blockquote>` +
          '<p>That’s an interesting topic. I wonder.</p>',
      ),
      'That’s an interesting topic. I wonder.',
    );
  });

  it('goes on through a response whose link stands alone, without its quotations or tags', () => {
    assert.equal(
      excerpt(
        `<h1><a href="${POST}">Hello</a></h1><blockquote>Feeds.</blockquote><p>I agree.</p>` +
          '<blockquote>Bots.</blockquote><p>They read it anyway.</p>' +
          '<p><a href="/tags/web">#web</a> <a href="/tags/feeds">#feeds</a></p>',
      ),
      'I agree. They read it anyway.',
    );
  });

  it('cuts a long response between words', () => {
    const cut =
      excerpt(`<p><a href="${POST}">Hello</a></p>${'<p>Some words here.</p>'.repeat(100)}`) ?? '';
    assert.match(cut, /^Some words here\. Some .*\w\S* …$/);
    assert.ok(
      cut.length > 480 && cut.length <= RESPONSE_EXCERPT_CHARACTERS + 2,
      String(cut.length),
    );
  });

  it('marks no omission when the paragraph with the link is all the page says', () => {
    assert.equal(
      excerpt(`<p>Today I read <a href="${POST}">a post</a> I liked.</p><p>#web</p>`),
      'Today I read a post I liked.',
    );
  });

  it('treats a few words beside the link as a label', () => {
    assert.equal(
      excerpt(`<p>In reply to <a href="${POST}">Hello</a></p><p>I disagree.</p>`),
      'I disagree.',
    );
  });

  it('counts the words of a language written without spaces', () => {
    assert.equal(
      excerpt(
        `<p>今日は散歩をした。</p><p><a href="${POST}">記事</a>を読みましたがとても面白い記事でした。</p>`,
      ),
      '記事を読みましたがとても面白い記事でした。 …',
    );
  });

  it('finds a link to the post that holds only a picture', () => {
    assert.equal(
      excerpt(
        `<p>A walk.</p><p><a href="${POST}"><img alt="Hello"></a> I loved this post a great deal.</p>`,
      ),
      'I loved this post a great deal. …',
    );
  });

  it('is the whole of a plain text with no link', () => {
    assert.equal(excerpt('Words without any markup'), 'Words without any markup');
  });

  it('is nothing when there is only a link, only a quotation or no words', () => {
    assert.equal(excerpt(`<p><a href="${POST}">Hello</a></p>`), undefined);
    assert.equal(excerpt('<blockquote>The post said this.</blockquote>'), undefined);
    assert.equal(excerpt('<p>…</p>'), undefined);
    assert.equal(excerpt(''), undefined);
  });

  it('cuts a long passage around the link, between words', () => {
    const before = 'before '.repeat(100);
    const after = ' after'.repeat(100);
    const cut = excerpt(`<p>${before}<a href="${POST}">the post</a>${after}</p>`) ?? '';

    assert.match(cut, /^… before .*the post after.* after …$/);
    assert.ok(cut.length <= MENTION_EXCERPT_CHARACTERS + 4, String(cut.length));
  });

  it('keeps the start of a long passage whose link is near it', () => {
    const cut = excerpt(`<p>I just read <a href="${POST}">it</a>${' words'.repeat(100)}</p>`) ?? '';
    assert.match(cut, /^I just read it words .* words …$/);
  });

  it('cuts a text without spaces', () => {
    const cut = excerpt(`<p>${'語'.repeat(1000)}</p>`) ?? '';
    assert.equal(cut, `${'語'.repeat(RESPONSE_EXCERPT_CHARACTERS)} …`);
  });

  it('reads a long run of hash marks quickly', () => {
    const text = `${'#a'.repeat(5000)} end`;
    assert.match(excerpt(`<p>${text}</p>`) ?? '', /^#a#a/);
  });

  it('marks the omission of a second paragraph that links to the post', () => {
    assert.equal(
      excerpt(`<p>I read <a href="${POST}">it</a> twice this week.</p>`.repeat(2)),
      'I read it twice this week. …',
    );
  });

  it('reads markup nested very deeply', () => {
    const deep = 100_000;
    assert.equal(excerpt(`${'<b>'.repeat(deep)}Deep words.${'</b>'.repeat(deep)}`), 'Deep words.');
  });
});
