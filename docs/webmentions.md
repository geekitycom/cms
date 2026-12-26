# Webmentions

A webmention is one page telling another page that it links to it. It does on
the open web what ActivityPub does on the fediverse. Sending and receiving are
both on by default. Each has a switch on the Discussion settings page.

| Setting in `site.json` | What it does                                                               |
| ---------------------- | -------------------------------------------------------------------------- |
| `webmentionsSend`      | Tell the external pages a post links to, when it is published or edited.   |
| `webmentionsReceive`   | Advertise the endpoints and accept webmentions and pingbacks sent to them. |

**Sending** runs on the same index changes as federation. A post saved in the
editor and a post edited on disk are handled the same way. A full scan sends
nothing.

For every external link in the rendered body, the sender looks for a
Webmention endpoint. It checks the `Link` header first, then the first `<link>`
or `<a>` with `rel="webmention"`. If the page has an endpoint, the sender
notifies it. The sender reads both versions of an edited post, so it also
notifies a page that was just _unlinked_. That page can then drop what it was
showing.

The sender records one outcome per link:

- `sent`
- `none`, for a page that takes no webmentions
- `failed`, with the reason. When the endpoint refuses, the reason is its status
  and the error text it answered with, if it sent JSON or plain text

`/admin/federation` shows the outcomes per post. The Resend button there queues
a job that sends them again from the file as it reads when the job runs.

**Only public addresses are fetched.** This covers the target page the sender
reads for an endpoint, the endpoint it posts to, and the source the receiver
verifies. Before each request, and again before following each redirect, the
site resolves the host name. It refuses the request when any address is
loopback, private, link-local or reserved, or listed in
[`deniedAddresses`](configuration.md#denied-addresses), and the connection
goes to the address that passed the check, not to a second resolution of the
name. A
refused endpoint is recorded as
`failed`. A refused source is treated as unreachable, so nothing already stored
from it changes.

**Links to the site's own pages** send no webmention. A post that cites another
post on the same site does not go through moderation, does not add to a comment
count, and does not make an HTTP request to the site itself. The index records
the link instead. The linked post or page lists the linking post among its
backlinks. The default theme prints backlinks as "Linked from" under the post,
separate from the comments.

A link counts for the document the site serves at its URL:

- A link to `/` counts for the page that the Reading setting makes the
  homepage.
- A link to a URL the site redirects, such as an imported `/?p=123`, counts for
  the document the redirect leads to.

A link to the site by its `http://` spelling, or with or without `www.` in
front of the host, is a link to the site's own page and sends no webmention.

The site follows redirects when it reads the backlinks. Editing a redirect file
moves a backlink without changing the post that holds the link. A draft,
future-dated, unlisted, private, or trashed post is never a backlink. See
[Backlinks](theme/page-shell.md#backlinks) for the `backlinks` context.

**Receiving** advertises `/_geekity/webmention` in two ways:

- a `Link` header on every representation of a document
- a `<link rel="webmention">` in the head

The endpoint takes a `POST` of `source` and `target` as an
`application/x-www-form-urlencoded` form, the type the Webmention spec has
senders use. Any other content type, `multipart/form-data` included, gets
`400`. A body longer than 16 KiB gets `413`, by its `Content-Length` or by the
bytes that arrive, and the endpoint reads no further. The endpoint queues
nothing for a request it refuses. It answers `202` for a request worth checking
and `400` for one that is not. A source on this site gets `400`, as
does a source that names the target page, with or without a fragment. A
source on a port other than 80 for `http` or 443 for `https` also gets `400`,
and the site does not fetch it. When the source redirects, the site follows a
redirect only to a URL on one of those ports. The site does not fetch its own pages, and a link
between them is a backlink, not a comment. It does the checks after it
answers:

1. It fetches the source, up to its first megabyte. It decodes the source in
   the character encoding that its `Content-Type` names. When the header names
   none, it uses the encoding that an XML declaration or a `<meta>` element in
   the first kilobyte names. Otherwise it uses UTF-8. The site decodes every
   other page that it fetches from another site in the same way: cited pages
   and their feeds, webmention endpoint discovery, IndieAuth client pages and
   the following list.
2. It checks that the source links to the target. Fragments do not count on
   either side, so a link to `POST#comments` verifies a webmention sent to
   `POST`, and a link to `POST` verifies one sent to `POST#comments`. A source
   that is not HTML has no links, so the site looks for the target's whole URL.
   In JSON (`application/json` or any `application/*+json` type), a string
   value must be exactly that URL; a longer string that contains it does not
   count. In plain text and other types, the URL must stand alone, ended by a
   space, a quote, a bracket, or the end of the text. A full stop or comma
   straight after it is allowed. A JSON body that does not parse is read as
   plain text.
3. It reads the source's microformats: `h-entry`, `h-card`, and whether it is a
   reply, a like, a repost, or a plain mention. It reads at most 1,000
   microformats from one page and at most 16 property classes from one
   element. It keeps the first 64 KiB of the text and of the markup of each
   property value, so a longer `e-content` is cut short. Relative `href` and
   `src` values in the `e-content` markup are resolved against the source URL,
   or against the page's `<base href>`, so links in a reply still work on this
   site.
   The author is the entry's own `p-author`, or else the `p-author` of the
   `h-feed` that holds the entry, or else the page's representative `h-card`:
   an `h-card` that is not inside another microformat and whose `u-url` is the
   source URL or a link marked `rel="me"`. An `h-card` inside the entry, such as
   the author of the post it replies to, is not used. An author written as a
   URL with no `h-card`, such as `<a class="u-author" href="…">Ada</a>`, is the
   author's page, and the link text, or else that page's host, is the name. The
   site does not fetch that page. An `h-card` with no `p-name` takes its name
   as mf2 implies it: the alt of the card's only `img` or `area`, or the title
   of its only `abbr`, at most one element down, else the card's text. So a
   card that is only an avatar, `<a class="h-card" href="…"><img alt="Ada"
src="…"></a>`, is named Ada. When there is no author or no name, the site
   shows the source's host. The author's name is put on one line and cut to 80
   characters, the comment form's limit. An author link or photo longer than
   500 characters, the form's limit for a website, is left out.
4. It files the result as a **pending comment** with `source: "webmention"`.

**One address can send only so many.** Each client address can send 60
webmentions and pingbacks together in 10 minutes. After that, the webmention
endpoint answers `429` with a `Retry-After` header, and the pingback endpoint
answers fault `0x0000`. Nothing is recorded or fetched for a refused request.
The site counts IPv6 addresses by their /64. Behind a proxy, set `trustProxy`
so that the site counts the address in `X-Forwarded-For`, not the proxy's
address. `rateLimit` in the site config sets another limit.

**Accepted webmentions are recorded before the answer.** Before the endpoint
answers `202`, it writes the webmention to `data/webmention-checks.json` with
the source, the target, and the sender's address, user agent and referrer for
the spam checker. If the site cannot write the record, the endpoint answers
`503` and the sender can try again. The site makes the check from the record
and removes the record when the check is done. When the site starts, it checks
each webmention still in the file, so a restart, a reload or a deploy between
the `202` and the end of the check loses nothing. A check that a reload cuts
off is made again by the next process.

The file holds one record for each source and target. The same pair sent
again while its check waits to start joins that check, so the source is read
once. When it arrives while the site is reading the source, the site reads the
source once more after that read ends, because the page may have changed. When
it arrives while the check waits to try again, it waits for that try. When
1,000 webmentions are waiting, the endpoint answers a new pair with `503` and a
`Retry-After` header, and records nothing.

The site checks up to four webmentions at once, and only one at a time from
one host, so a source that answers slowly holds up only the checks for its own
host. The 15-second limit on reading a source covers the DNS lookups for it and
for each redirect, so a name server that never answers does not hold a check
past it.

The check finds the post from the target when it runs, not when the webmention
arrives. A post that is trashed, unpublished or moved in between gets nothing,
and the same is true when `webmentionsReceive` is turned off in between.

When the site cannot read the source, as for a timeout, a 5xx answer or a 401,
it keeps the record and checks again after one minute, ten minutes, one hour
and six hours. After the fifth failed check, it logs a warning and removes the
record. A site config can set other delays, another limit on waiting
webmentions, and another pingback deadline:

```ts
export default defineConfig({
  webmentions: {
    retryDelaysMs: [60_000, 600_000, 3_600_000, 21_600_000],
    maxWaiting: 1000,
    pingbackAnswerMs: 20_000,
    rateLimit: { requests: 60, windowSeconds: 600 },
  },
});
```

The comment goes in the same file, the same thread, and the same moderation
queue as every other comment. It goes through the same `commentChecker` seam.
A checker can tell a webmention from a form submission by its `source`. The
site reports a webmention to Akismet as a `webmention`, not as a `comment`.

A reply can name, in `u-in-reply-to`, a reply that is already on the post.
The site reads the first 8 distinct `u-in-reply-to` values and ignores the
rest. A named reply can be:

- a comment, by its own page or its `#comment-{key}` anchor
- an earlier webmention of any kind (a reply, like, repost, mention or RSVP),
  by the page it was sent from
- a fediverse reply, by its url or id

The new reply threads under the named reply. When the source is edited and
sent again, the reply moves with it. A webmention sent to a comment's page,
`/comment/{key}/`, lands on that comment's post.

A source can carry replies from other pages in its `h-entry`, as
`p-comment h-cite` items or as `h-entry` or `h-cite` children whose
`u-in-reply-to` is the entry. This is a salmention. The site files each
carried reply as a pending webmention under the source, with the reply's own
page as its URL. It reads at most 20 carried replies from one source, at most
8 levels deep. The spam checker is asked only about the source. The replies a
spam source carries are filed as spam, and the others wait for a moderator.
The moderators get one notice for the source and the replies it carries. When
the source stops carrying a reply, the site removes it, unless the reply's own
page has since sent its own webmention. When more than one source carries the
same reply, the site keeps one entry and records every source that carries it,
in `carriers` in the comment file. The entry shows the words of the source
that carried it first. When a source stops carrying the reply, the site takes
that source off the list and removes the reply only when no source is left.
When the source that the reply is shown under drops it, the reply passes to
the next source on the list, threads under that source's entry and keeps its
status, so an approved reply stays approved. The site reads only the source
that was sent, not the other sources on the list.

A target on this site counts for the document a request for it would reach,
following the site's own redirects:

- The permalink with or without its trailing slash.
- `/`, for the page that the Reading setting makes the homepage.
- The `http://` spelling of the site, and the host with or without `www.`.
- A former permalink in a document's `redirect_from`.
- A declared redirect in `content/_data/redirects.json` or
  `content/_data/redirects/`, such as an imported `/?p=123`.

The endpoint refuses any other target on this site with a query string,
because no page here has one. A check that waits in the record looks the target
up again when it runs, so a post renamed after the `202` gets the webmention at
its new permalink, through the `redirect_from` the rename leaves.

The source URL, without any fragment, identifies a webmention: `X` and
`X#reply` are one source. When a page sends its webmention again, the site updates the earlier entry and does not add a second one. When
the link is gone from the source, or the source answers 404 or 410, the site
removes the entry. An entry imported from the old site (`migrated: true`) is
kept when its source answers 404 or 410: anybody can send that source again,
and a dead link on an old page is not its author taking the mention back. Any other failure to read the source, such as a 401, 403,
408, 429, 451 or 5xx answer or a timeout, changes nothing. A source larger
than a megabyte that has no link to the target in its first megabyte also
changes nothing, because the link can be in the part that was not read. A source that does
not link to the target but still links to another URL of the same post keeps
its entry. Those URLs are the post's page, a former permalink, a comment page
on the post, a URL that a declared redirect leads to the post, such as an
imported `/?p=123`, and a syndicated copy.

The kind of a webmention is read against every one of those URLs, not only
the target the sender named. A page that likes the post and links one of its
comment pages is a like whichever of the two is sent as the target.

An approved entry stays approved only while the page says the same thing. When
its kind, author name, author link, author photo or words change, the site
decides the entry again as if it were new: it goes back to the moderation queue
and the moderators get a new notice. Until a moderator approves it again, the
post does not show it, and its replies sit under a placeholder that says the
comment is no longer shown. A pending entry stays pending. When what it says
changes, the moderators get a new notice, up to the
[daily limit for one comment](comments.md#being-told-about-one). A spam entry stays spam. When the page gives no `dt-published`, the
entry keeps the date it was first stored with.

The site reads `dt-published` as an ISO 8601 date and time, with `T` or a
space between the two, an offset such as `Z`, `+01:00` or `+0100`, or a date
alone. A time with no offset is read as UTC. The site ignores a value it
cannot read, a date before 1990, and a date more than a day after it reads
the page. A new entry with no usable date takes the time the site read the
page as its date; an entry already stored keeps the date it has.

Closing rules do not apply. A post that no longer takes comments still receives
webmentions, as it still receives fediverse replies.

**Pingbacks** are how most WordPress sites report a link. The
`webmentionsReceive` switch also accepts them at `/_geekity/pingback`. The
site advertises the endpoint as an absolute URL in an `X-Pingback` header and
a `<link rel="pingback">` on every post and page.

A `pingback.ping(source, target)` XML-RPC call goes through the same check,
record, verification, spam checker, and moderation queue as a webmention. The site
files it as the same comment, so a link that was pinged and mentioned is one
entry. A ping whose target is a recorded syndicated copy of a post is filed on
that post, as a webmention to the copy is. XML-RPC expects an answer, so the endpoint waits up to 20 seconds
(`pingbackAnswerMs`) for the check before it replies. The answer reports the
first check; a source that could not be read is checked again later, as for a
webmention. When the check is still running at the deadline, the endpoint
answers `0x0000` with "The source is still being checked". The record keeps
the ping, and the check runs to the end and files it as usual. When the site
is stopping, or the same ping waits to be checked again after a failed read,
the endpoint reads nothing and answers `0x0000` with "The ping is kept and
checked later". The record waits for the next try. When 1,000
checks are waiting, a new ping gets `0x0000` and is not recorded. A failure returns one of the spec's fault codes.
The fault string is fixed text for each case. When the source could not be
read, the string does not say why; the site writes the reason to its log:

| Code     | Meaning                                                                                                                                                                                                                                                                                                                 |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0x0000` | The ping was not accepted, its address has sent too many, too many checks are waiting, the check is still running at the deadline, the source was not read now because the site is stopping or the ping waits to be checked again, or the site could not record the ping. The cause is on this site, not at the source. |
| `0x0010` | The source answers 404 or 410, its URL is not a public `http` or `https` page, it is on a port other than 80 or 443, or it is a page on this site.                                                                                                                                                                      |
| `0x0011` | The source does not link here.                                                                                                                                                                                                                                                                                          |
| `0x0020` | The target does not exist.                                                                                                                                                                                                                                                                                              |
| `0x0021` | The target takes no pingbacks.                                                                                                                                                                                                                                                                                          |
| `0x0030` | The ping was sent before. The site still rewrites the entry from the source as it reads now.                                                                                                                                                                                                                            |
| `0x0032` | The source could not be read this time: it timed out, the server failed, it answered any 4xx status other than 404 and 410, its host resolves to a private address, or it is larger than a megabyte and has no link in the part that was read. Nothing stored changes, and the site checks the source again later.      |
| `-32700` | The body is over 16 KB, the XML is not well formed, or it has a document type or entity declaration, a processing instruction other than the XML declaration, or an entity other than XML's five predefined ones and numeric references. The site refuses these before it resolves anything.                            |

The parser takes any well-formed spelling of the call: attributes on elements,
space before `>`, comments, an empty `<params/>`, and a string value in a CDATA
section. Each value is a `<string>` or untyped text; any other XML-RPC type is
refused with `-32700`.

The CMS does not send pingbacks.

## Syndication targets

Some services copy a post when the post links to them and sends them a
webmention. They answer with the address of the copy. IndieNews lists posts
about the IndieWeb. Bridgy Publish posts to Mastodon, Bluesky, GitHub, and
Flickr. The CMS does not know any of them by name.

List the targets your site uses on the admin's **Posts > Syndication** screen
(`/admin/syndication`). The screen reads and writes
`content/_data/syndicationTargets.json`. The file is the source of truth, and
you can also edit it by hand:

```json
[
  {
    "id": "indienews",
    "name": "IndieNews",
    "url": "https://news.indieweb.org/en",
    "tag": "indienews"
  },
  {
    "id": "mastodon",
    "name": "Mastodon",
    "url": "https://brid.gy/publish/mastodon"
  }
]
```

| Key         | What it is                                                                                    |
| ----------- | --------------------------------------------------------------------------------------------- |
| `id`        | What a post's `syndicate-to` lists. Letters, digits, `.`, `-` and `_`.                        |
| `name`      | What the editor's checkbox and the post's link say.                                           |
| `url`       | The page the post links to and sends its webmention to. May hold `{lang}`.                    |
| `tag`       | Optional. A post carrying this tag is sent to the target without listing it.                  |
| `languages` | Optional. The language tags the target takes posts in. A post in any other language skips it. |

The site ignores an entry that is missing any of the first three keys, repeats
an id, or has a `languages` value that is not a list of language tags. It
reports the entry in the log when the site starts. The Syndication screen shows
the entry with its problem, so you can fix or remove it there. With no file,
the site has no targets.

The screen has a panel for each entry, in file order, and an **Add a target**
form. A save is checked by the same rules the site uses to read the file. If a
field breaks a rule, the form marks it and the file stays unchanged. A save
that passes is written atomically. The editor's **Syndicate to** checkboxes and
Micropub's `q=syndicate-to` offer the change on the next request. The screen
refuses a save or remove when the entry changed in the file after the page was
drawn. If the file is not a JSON list, the screen shows the problem and never
saves over the file.

To keep the default theme's old IndieNews link, add a target with the id
`indienews`, the url `https://news.indieweb.org/{lang}` and the tag `indienews`.

Some targets have a page per language. IndieNews has `news.indieweb.org/en`,
`/de`, `/fr`, and more. Declare one target and put `{lang}` where the language
goes:

```json
{
  "id": "indienews",
  "name": "IndieNews",
  "url": "https://news.indieweb.org/{lang}",
  "tag": "indienews",
  "languages": ["en", "de", "fr"]
}
```

The CMS fills `{lang}` with the post's language. That is its `lang` front
matter, or the site's language when the post names none.

- With `languages`, a post in a language the list does not name does not link
  to the target and does not notify it. A regional tag counts as its language,
  so a `de-AT` post goes to `news.indieweb.org/de`. `{lang}` takes the tag from
  the list.
- Without `languages`, `{lang}` takes the post's own tag as written, including
  the region.

A post selects targets in one of two ways:

- **By listing them.** The post editor has a **Syndicate to** checkbox for each
  target. Saving writes the ticked ids into the front matter as
  `syndicate-to: [indienews, mastodon]`. An id that no target declares is kept
  as written.
- **By its tags.** A post tagged `indienews` is sent to the target whose `tag`
  is `indienews`. The WordPress IndieNews plugin worked the same way.

The default theme links to each selected target at the end of the Published
line, inside the post's `h-entry`, as `<a class="u-syndication"
href="https://news.indieweb.org/en">IndieNews</a>`. IndieNews and Bridgy
Publish check for that link when they fetch the post. A theme of your own must
print it after the post's copies. IndieNews reads the last `u-syndication` link
to its own site as the target, and refuses an update when that link is the
copy. When the post is
published or updated, the sender adds each selected target to the pages it
notifies. It adds the post that a reply answers in the same way. Nothing is
sent while a page is served.

A target that answers `201` or `202` with a `Location` header has made a copy.
The site adds its address to the post's own `syndication` list, without
changing `updated` (decision-69). The theme prints each copy after the dates as
**Also on**, with a `u-syndication` link. To record a copy you made by hand,
add it to the same list. The site leaves hand-written addresses alone:

```yaml
syndication:
  - https://mastodon.social/@me/113000000000000000
```

A target's new answer replaces the copy it made before. The site records which
target made each copy in its database, because a Bridgy Publish copy lives on
the silo's host and its address does not name the target. Losing the database
loses only that record. A copy then stays listed after its target is
deselected, and you remove it by hand.

Removing a target from `syndicate-to`, or removing its tag, removes the link.
The sender then notifies the target, as it notifies any page a post stops
linking to, and takes the target's copy out of `syndication`. IndieNews takes
the post down when it finds the link gone. Drafting or trashing the post has
the same effect.

A site that kept copies in `content/_data/syndication.json` has them moved into
the posts on its first start after the upgrade. See
[Sites that kept these in files](content.md#sites-that-kept-these-in-files).

The posts table on `/admin/federation` lists each selected target with the
result of its last webmention and a link to its copy. **Resend** queues a job
that sends to the targets again.
