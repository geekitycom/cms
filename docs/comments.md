# Comments and the contact form

## Comments

A visitor can comment on a post on the page. Comments appear in the same thread
as fediverse replies, not in a separate section.

Each post's comments are a file in `content/_data/comments/`, named after the
post's permalink. The post at `/2026/07/i-♥-rss/` has
`2026-07-i-rss-42b19e35ee9d0742.json`. The first part is the permalink in lower
case, with a hyphen for each run of characters other than a-z and 0-9, cut to
80 characters. The last part is the first 16 hexadecimal digits of the SHA-256
of the permalink, so two posts never share a file. The `post` key in the file
is the permalink. The `comments` key is the list, and each comment holds these
fields:

- its id, source, kind and status
- its author
- the Markdown and the HTML rendered from it
- when it was submitted
- what it answers

Because comments are files:

- They are in git beside the posts.
- An Eleventy build of the same directory shows them.
- The `comments` table is an index. The server empties it and reads it back
  from the files on every boot.

The commenter's email and the salted hash of their IP address are not in that
file. Everything under `content/` is published and goes into git, so both are
in a file of the same name in `data/comments/` (mode `0600`), keyed by comment
id. On a site upgrading from a version that kept either one in the comment
file, the next boot moves it there. The next boot also moves an email that
someone typed into a comment file by hand. The boot changes the current files
only: what was committed stays in the repository's history.

The boot removes an email or a hash whose comment is in no comment file, and
logs how many comments it removed them for. While any comment file cannot be
read, it removes none.

When a post's permalink changes, its comments, emails and address hashes move
to the files for the new permalink. The server finds the new permalink from the
edit when the file kept its name, or from the post's `redirect_from`. If
another post has the old permalink by then, the comments there stay with that
post, unless it is in the trash. If you rename a post's file and change its
permalink outside the admin, add the old permalink to `redirect_from`.

When a document is [deleted from the trash permanently](admin.md#the-trash),
both files for its permalink are deleted, and both files for each address in
its `redirect_from`. The files for an address that another document has or used
to have are kept. A file from an earlier version that names no post, and that
the server could not match to one, is also kept.

Earlier versions named both files after the post's slug, so two posts with the
same slug shared a file. The next boot renames each file after the permalink of
its post, and logs how many it renamed. It sorts the comments in a shared file
as follows:

- A webmention goes to the post it was sent to, when its key was made from the
  permalink of that post.
- Every other comment goes to the post the file names, which had the slug when
  a comment was last saved. The file does not say which post each of these was
  left on. The server logs a warning that names the posts.
- If the post the file names no longer exists, they go to the newest post with
  its slug. If there is none, the file is renamed after the permalink it
  records.

A post in the trash and a draft still exist. A document that cannot be read,
for example because its front matter is not valid YAML, may be the post the
file names. So while any document cannot be read, a file whose post is not
found keeps its old name. The server logs a warning that names the comment
file, its post and the documents, and tries again at the next boot. Until then:

- The site shows the comments in the file on the post the file names.
- A new comment on that post goes to a file with the new name. The two files
  become one when the old one is renamed.
- The comments in the old file cannot be approved, edited or deleted. The
  attempt is refused with an error that names the file.
- The retention sweep and an erasure request skip the old file and name it.
- An Eleventy build does not show the comments in the old file.

A comment file that does not parse, or whose emails do not, keeps its name
until it is repaired.

If either file for a post does not parse as JSON, for example after a hand edit
or a git merge conflict, the server does not write to it or remove it. A new
comment or webmention on that post is refused, and the error names the file.
Moderating that post's comments is refused with the same error. The retention
sweep and an erasure request skip that post, log a warning that names the
file, and go on to every other post; an erasure also names the post on
**Tools > Personal data**. On boot, the server leaves that post's comments out
of the index and logs a warning that names the file, and every other post is
indexed as usual. Repair the file and restart to bring its comments back.

An entry in a comment file that the server cannot read as a comment, such as
one with no `id` or no author name, is not shown, and every write puts it back
as it was, in its place among the other entries. When a comment it answers
gets a new id, its `inReplyTo` names the new id; nothing else in it changes.

An entry that parses but is not an object, or has no `id` or no author `name`,
is not shown or indexed. Every write to that post keeps it in the file,
unchanged, after the comments it can read, and keeps the email `data/` holds
under its `id`. Add the missing field to bring it back.

### Writing comments from a command

A plugin command such as `geekity import wordpress` can write comments
while the site is running. The command and the server take turns on each file.
A writer creates `<file>.lock` beside the comment file, reads the file, writes
it, updates the index and removes the lock. The other writer waits until the
lock is gone. If a process stops without removing its lock, the next writer
removes it: at once when the process has ended, or when the lock is 10 seconds
old.

A write to the database waits up to 5 seconds for another process to finish its
own write, and then fails.

A rebuild of the index reads the comment files while it holds the database
against other writers. A comment that a command saves during a rebuild is
therefore in the index afterwards.

If no server is running, the command first does the boot steps above: it moves
emails and address hashes out of comment files, gives old comments their keys,
renames old files and reads the files into the index. If a server is running, the command skips
these steps, because the server did them when it started. To have a hand edit
read into the index of a running site, restart the site or use
[**Tools > Content index**](content.md#rebuilding-the-index-from-the-admin).

### Keys

Every comment has one key of 16 lowercase hex digits (decision-51). The key is
used in these places:

- the comment's `id` in its file
- its anchor `#comment-{key}` on the post
- its replies feed `/replies/{key}/`
- its page `/comment/{key}/`, for a comment left through the form

Every URL the site prints uses this key, and no other id format.

| Comment                                         | Its key                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Left through the form                           | 16 random hex digits, created when it is submitted.                                         |
| A webmention                                    | The first 16 hex digits of the SHA-256 of its source URL, a space and the post's permalink. |
| A fediverse reply, quote, like or boost         | The first 16 hex digits of the SHA-256 of its note or activity id.                          |
| An edit that waits                              | The first 16 hex digits of the SHA-256 of the note's id, a space and the new words as HTML. |
| Imported, with an identity elsewhere (`origin`) | The key the same comment would get if it arrived here, from its `origin`.                   |
| Imported, with none (a WordPress form comment)  | The first 16 hex digits of the SHA-256 of its old comment URL.                              |

The server refuses to store a comment under any other id. The error names the
file and the id. An entry that someone typed into a comment file with another id
does not stop new comments or moderation on that post. The next boot gives it
the key of its id.

On a site upgrading from 0.29, the next boot re-keys two kinds of old id in
place: UUID ids, and the URL ids that plugin-wordpress 0.2.0 wrote. Each gets
the key of its old id. These follow the change:

- the replies that name them
- the emails and address hashes in `data/comments/`
- any Markdown that links `/comment/{old}/` or `#comment-{old}`

The old URLs do not redirect. On a site whose ids are all keys, the boot reads
the files and writes nothing.

### Migrated comments

A comment imported from another system carries `migrated: true`. If it had an
identity elsewhere, it also carries `origin`:

- a fediverse reply's note id
- a like's or a boost's activity id
- a webmention's source URL

A migrated fediverse comment also carries `actor`, the id of the actor who wrote
it, when the export named one. plugin-wordpress writes all three.

A migrated comment shows on its post, in its thread and on its own page like any
other comment, and replies to it thread under it. It is in no feed, and in no
count that a feed advertises:

- not `/comments/feed/`
- not `{permalink}feed/`
- not `/replies/{key}/`
- not `source:comments`

Why: it was published before the site moved here. A subscriber to the old
comments feed sees nothing new at cutover.

A native reply under a migrated comment is new, so it appears in the feeds. It
names the migrated comment in `source:inReplyTo` by its guid. The guid is the
`/comment/{key}/` page for an imported form comment, otherwise its `origin`,
otherwise its `url`.

If the same comment arrives again, the site keeps the stored one, with the
moderator's decision on it. A decision a moderator makes while the comment
checker is judging the resent copy stands too, unless the checker calls the
new copy spam. An approval made in that time does not count for a copy with
other words, which is decided again. The server matches arrivals as follows:

- A resent webmention matches by its source.
- A redelivered `Create` or `Like`, and a note that the
  [reply backfill](federation.md#replies-to-fediverse-replies) reads, match by
  note or activity id against the stored comment's `origin`. The inbox line is
  not shown, and the backfill does not log the note.
- A like or a boost from the same actor as an imported one is the same
  reaction. The server matches the inbox line's actor against the stored
  comment's `actor`.

When the author of an imported fediverse reply sends a `Delete` of it, the site
deletes the stored comment. The sender must be the stored comment's `actor`. A
comment with no `actor` stays. When the account itself is deleted, its imported
likes and boosts go too.

When the author edits an imported fediverse reply and the edit is not addressed to
the public, the site deletes the stored comment. Any other edit changes nothing: the
comment keeps the words it was imported with.

An answer to an imported fediverse note threads under the imported comment. The
backfill reads that note's `replies` collection by its `origin`.

Four settings and one front-matter key decide whether a post or a page
accepts comments. All of them are on **Settings > Discussion** except the
front-matter key, which the editor offers. The server reads them in one place,
so the form and the endpoint always agree.

| Where                                      | What it says                                                                                                      |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `comments` in `site.json`                  | Whether the site takes comments at all. On by default. Off is off everywhere, whatever a document says.           |
| `commentsOnPosts` in `site.json`           | Whether a post takes comments when its front matter does not say. `true` by default.                              |
| `commentsOnPages` in `site.json`           | Whether a page takes comments when its front matter does not say. `false` by default, as in WordPress.            |
| `commentsCloseAfterDays` in `site.json`    | Days after a document's `date` that it closes, for posts and pages alike. `14` by default; `0` never closes.      |
| `comments: true` / `false` in front matter | The document's own answer. It beats the type setting and the closing window in both directions. Drafts take none. |

A wiki page has no type setting. It takes comments only when its front matter
says `comments: true`, and the closing window does not apply, because it has
no `date`.

A document with no `date`, which most pages are, has no age and never closes.
In the editor, "Follow the site settings" leaves the front-matter key out and
names what the type setting currently gives, for example "Follow the site
settings (closed for pages)".

Closing comments stops new ones and nothing else. A closed post or page, and a
site with comments switched off, still shows every comment, webmention, reply
post and fediverse response it has, and keeps them in its comments feed and in
the site's. Only the form and the endpoint follow the open or closed rule. A
reply, a like or a boost from the fediverse arrives because a remote server
sent it, whatever these settings say.

The server holds a comment for a moderator unless the same **name and email**
had a comment approved before, sent from the form or imported. A comment with
no email never matches. Approved webmentions, fediverse comments
and imported comments by a site user do not count as earlier approvals.

The form posts to `/_geekity/comments` as an
`application/x-www-form-urlencoded` form, which is what the default theme's
form sends. A theme may post it as `multipart/form-data` instead. A body longer
than 256 KiB gets `413`, by its `Content-Length` or by the bytes that arrive,
and the server reads no further and stores nothing. A body that does not parse
as its content type gets `400`.

A submission with a field to put right gets the form back, and does not count
toward the rate limit. The others meet these defences, in order, when a
stranger sends them:

- a minimum time between rendering the form and submitting it
- a per-address rate limit of five comments in ten minutes. The ten minutes
  start with the first comment. Until they end, a sixth comment gets `429` with
  the seconds left in `Retry-After`. The site counts a comment when it arrives,
  before it asks the challenge or the checker, so comments sent at the same time
  are held to the same limit. It counts IPv6 addresses by their /64.
- a honeypot field. A comment that filled it in is filed as spam and nobody is
  told. The challenge and the checker are not asked.
- the form challenge, if the site has one. A comment with no answer, or one
  the challenge rejects, is filed as spam and nobody is told. See
  [hCaptcha](#hcaptcha).
- the comment checker, if the site has one. See [Akismet](#akismet).

A reply from a signed-in user meets none of these. It does not count toward the
rate limit on comments from the same address.

The website field takes an `http://` or `https://` address, or a bare host such
as `example.com` or `example.com:8080`. The site drops a user name or password
in the address.

A reply can answer an approved comment or webmention reply on the same post. If
the one it names is waiting, filed as spam or gone, the reply is kept and goes
under the post instead.

Comments render from Markdown with raw HTML off, images not embedded and every
link marked `rel="nofollow ugc"`.

A site can pass every submission to a service:

```ts
export default defineConfig({
  commentChecker: {
    async check(submission) {
      // submission carries the comment, the post's URL, and the commenter's
      // address, user agent and referrer, which is everything Akismet asks for.
      return 'spam' | 'discard' | 'ham' | 'unknown';
    },
    async reportSpam(report) {}, // a moderator marked a comment as spam
    async reportHam(report) {}, // a moderator moved a comment out of spam
  },
});
```

If a checker throws, the server logs the error and treats it as no opinion. A
service that is down never stops a site from taking comments.
`/admin/comments` is the moderation queue. The dashboard shows how many
comments are waiting.

### Fediverse replies that wait for review

A fediverse reply does not pass through the form, so the name and email rule
does not apply to it. **Show fediverse replies** on Settings > Discussion
(`fediverseReplies` in `site.json`) decides which replies show on the page as
they arrive and which wait in the moderation queue. It decides the same for
posts that quote one of the site's posts:

| Value             | What it does                                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `show`            | Every reply and quote shows at once.                                                                                                |
| `known` (default) | A reply or quote shows at once when its author follows the site, or has a reply approved or already shown on a page. The rest wait. |
| `hold`            | Every reply and quote waits. An edit of one that is on a page waits too.                                                            |

The rule is for replies and quotes addressed to the public, unlisted ones
included. A direct or followers-only one never shows and never waits; see
[what the inbox log holds](federation.md).

The server applies the rule when a reply arrives, whether it was delivered to
the inbox or fetched by the [reply backfill](federation.md#replies-to-fediverse-replies).
It does not apply it when a page is drawn, so a reply already on a page stays
there when the rule changes.

The answer is in the inbox log. The line of a new reply or quote has `"review":
"shown"` or `"review": "waiting"` in it from the moment it is written. A line
with no `review` is from a version that did not keep one, and its reply or quote
stays on the page. The post's page, the comments feeds, the Federation screen,
the dashboard cards and `inbox_search` all go by this word and by the stored
comment.

A reply can arrive before the post or the reply it answers. It waits, whatever
the rule says. When what it answers arrives, the server applies the rule to it.
The server also applies the rule at each start to every waiting reply that has
no stored comment yet.

A reply that waits is stored as a pending comment in the post's comment file,
with its note id as its `origin` and its sender as its `actor`. From there it is
moderated like any other comment:

- It is in `/admin/comments` and sends the Waiting for review notice, with
  approve, spam and delete links.
- Approving it shows it once, in its place in the thread. Under `known`, that
  account's later replies then show at once.
- Spam or delete keeps it off the page. A moderator's delete also removes the
  reply's `Create` from the inbox log and adds the note's id and its author to
  `content/_data/federation/refusedNotes.json`. The site then ignores the note
  when it is delivered or fetched again. If the server stops during a delete, it
  finishes the delete at its next start.
- When its author sends an `Update` while it waits, the stored copy takes the
  new words and the moderators get a notice with them. When its author sends a
  `Delete` of the reply or of the account, the stored copy goes, also after it was
  approved.

**Quotes.** The site approves a request to quote a post at once, whatever the
rule says, so other servers can show the quote (see
[Quote posts](federation.md#quote-posts)). The rule decides whether the quote
shows on this site. A quote that waits is a pending comment of kind `mention`,
and is moderated as a reply is. Once approved, it shows with the post's other
mentions. An approved quote does not make its author known; only an approved
reply does. A post that both replies and quotes is a reply and is in the queue
once. When the author deletes the quote or undoes the request, the quote leaves
the queue and the page.

**Edits.** When the author of a reply or quote on a page edits it:

- Under `show` and `known`, the page takes the new words at once.
- Under `hold`, the edit waits in the queue. The page and the feeds keep the
  words they have.

An edit that waits is a pending comment of its own. Its `edits` is the id of the
note it is an edit of. The queue, the notice and the page behind the notice's
links show the words on the page and the new words. The actions are for the edit
alone:

| Action  | What it does                                                                                    |
| ------- | ----------------------------------------------------------------------------------------------- |
| Approve | The new words replace the ones on the page, and the edit leaves the queue.                      |
| Spam    | The page keeps its words. The edit moves to the Spam list and can still be approved from there. |
| Delete  | The page keeps its words. The site refuses this edit, but not the reply or its other edits.     |

A note has one edit in the queue. A later edit replaces it, sends a new notice,
and the links in the earlier notice no longer work. An edit back to the words on
the page takes the waiting edit away. When the author deletes the note, or a
moderator deletes the reply, the edit goes with it. An edit that arrives after
its author deleted the note is ignored.

Edits can arrive in the wrong order. An edit older than one the site already
received changes nothing, under any rule. This is also true when the later one
waits, was refused, or was itself taken back. The date of an edit is the note's
`updated`. An `Update` with no `updated` has no date, because some servers send
`updated` with some edits only. When two edits have the same date, or one has none,
the last to arrive counts. A date in the future counts as the time of arrival, so it
does not keep later edits away. The site keeps the newest
date in the reply's line in the inbox log, as the note's `updated`. An `Update`
with no words changes nothing. An `Update` that arrives before the reply it is
about is ignored.

When a moderator deletes an edit, another `Update` with the same words changes
nothing, under any rule. An edit with other words is taken as usual.

An edit can arrive while the post is not in the index, for example because it
was changed to a draft. Under `hold`, the note then takes the new words and
waits. When the post is back, the note is off its page and in the queue with
the new words until a moderator approves it. This also holds when the server
restarts in between, and for a reply or quote that first arrives while the post
is away.

A quote with no [approval](federation.md#quote-posts) is on no page. Under
`hold`, an edit of one puts the new words in the note, and nothing goes in the
queue. If the site approves the quote later, the note waits in the queue with
those words.

A reply that shows under the rule has no stored comment, so its words are in the
inbox log. When such a reply takes an edit, the server writes the new words into
its line in the log.

`refusedNotes.json` is a list of `{ "id", "actor" }` objects and holds none of
the reply's words. An entry for a deleted edit also has `edit`, the edit's key
(see [Keys](#keys)), and `id` is then the note it is an edit of. To let a note
or an edit in again, remove its entry. The site shows or
holds the note the next time it is delivered or fetched. Deleting a migrated
fediverse comment adds an entry too, so remove that entry before you import the
comment again.

A fediverse reply is not held like a form comment because a public reply can
already be read on its author's server and in their followers' timelines.
Holding it hides nothing there. It only keeps it out of the thread on the page.
The sender is also a signed actor, not an anonymous visitor. Spam and pile-ons come from accounts the
site does not know, so under the default only their first reply waits. The
site's actor follows nobody, so the rule has no "accounts I follow" choice.
Backlog decision-68 has the reasoning, and decision-72 has it for quotes and
edits.

### A comment's own page

A comment left through the form has its own page at `/comment/{key}/` (see
[Keys](#keys)). That page is the comment's URL in the thread and in both
comments feeds. A site that replies to the comment fetches the comment, not the
whole post. The `#comment-{key}` anchor on the post stays, so an old link still
scrolls to the comment. A webmention or a fediverse reply has no such page. Its
URL is the page it came from.

The page layout:

- The comment is the page's one `h-entry`. Its `u-in-reply-to` is the post or
  the comment it answers.
- Above it is the thread from the post down. Each step is a nested
  `u-in-reply-to h-cite`.
- Below it are the replies to it, at every depth.

If a visitor may not see an ancestor, the page shows a placeholder that says the
comment is no longer shown. The thread on the post shows the same placeholder
above an approved reply to a pending, spam or deleted comment.

The page answers only for an approved comment, and only when the post would:

- 410 once the post is deleted.
- 404 while the post is not public or is not showing its conversation.

The page is `noindex`. It is absent from the sitemap, the post feeds and
search. Backlog doc-6 has the rules. Its Markdown is at
`/comment/{key}/index.md`, and by `Accept: text/markdown`. See
[The Markdown](public-site.md#the-markdown).

### Replying while signed in

A comment is something a visitor says on the site. A post is something a
signed-in user says. So when a signed-in user replies, in the thread or in the
Reply box on the moderation screen, the reply is a reply post, not a comment. It
is one file under `posts/`, saved the same way the editor and Micropub save
posts. The thread shows it inline under what it answers. Its `in-reply-to` is
what it answers:

| Answering          | `in-reply-to`                     | It also                                                  |
| ------------------ | --------------------------------- | -------------------------------------------------------- |
| The post           | The post's permalink              |                                                          |
| A native comment   | The comment's `/comment/{key}/`   | Emails the commenter once, if they asked about replies.  |
| A webmention reply | The page the webmention came from | Sends that page a webmention.                            |
| A fediverse reply  | The note's id                     | Federates in reply to the note, addressed to its author. |
| A reply post       | The reply post's permalink        |                                                          |

The signed-in form and the moderation screen's Reply box have an "Include in
posts and feeds" checkbox. It is unchecked by default.

- Unchecked, the reply post is [unlisted](content.md#unlisted-posts). It has
  its own page and appears in the thread, but in no listing or post feed.
- Checked, it is public.

Either way, it reaches the comment or reply it answers. A visitor's form has no
such checkbox.

A signed-in user gets a Reply link on every reply in a thread, including
webmentions and fediverse replies. A visitor gets one on native comments only. A
visitor's reply is always a native comment, so a visitor's answer to a fediverse
reply sends nothing over ActivityPub.

A reply post written in the editor or over Micropub joins a thread the same way,
when its `in-reply-to` names the post or anything in its thread:

- a comment's page or `#comment-` anchor
- a webmention's page
- a note's id

Its reply context quotes that comment from the site's own records, not from the
page it is on, and says "In reply to a comment by" and the comment's author. A
reply post that answers one of the site's own posts or pages takes that post's
title, words and author from the index too. The site never fetches its own
page.

For a reply post from any of these sources, the server emails the commenter
once. It sends the email when the reply post is first published. It does not
send it again when the reply post is edited, trashed and restored, or when the
site restarts.

In the thread, a reply post's author link has no `rel="nofollow ugc"`. That
attribute is for visitors, webmentions and the fediverse. A webmention or a
fediverse reply to a reply post also threads under it in the original thread.
Comments written before this feature stay comments. Backlog doc-6 and
decision-47 have the rules.

### Being told about one

With mail configured, the site emails each user who has an address about the
events they have turned on. Each user chooses their own on Settings >
Notifications (`/admin/settings/notifications`). The page has an on/off switch
for each event and, for an event that can be batched, how often it arrives:
as they arrive, an hourly digest or a daily digest. A user who has not changed
an event gets its default:

| Event                              | Default                   | What it tells you                                                                                                                                                                                                                                                                                 |
| ---------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Waiting for review                 | On, as they arrive        | A form comment, a webmention or a [held fediverse reply, quote or edit](#fediverse-replies-that-wait-for-review) is in the moderation queue. The message has approve, spam and delete links.                                                                                                      |
| New published comments and replies | On, as they arrive        | Something went on a page with no moderator: a form comment or webmention approved on arrival because its author was approved before or a checker said `ham`, or a fediverse reply the review rule shows. A moderator's own approval sends nothing, and neither does a reply the backfill fetched. |
| Likes and boosts                   | Off, daily when turned on | Someone liked or boosted one of the site's own posts. A relay's boost sends nothing.                                                                                                                                                                                                              |
| Quotes                             | On, daily                 | The site approved a quote of one of its posts for the first time, also when the quote waits for review here. The message has what the quoter wrote, unless the quote is not public.                                                                                                               |
| New followers                      | On, daily                 | Someone new followed one of the site's accounts. A relay is not a follower and sends nothing.                                                                                                                                                                                                     |

Across all of them:

- Each activity is told once. A remote server that delivers the same like,
  follow or reply again sends nothing more.
- An `Undo` of a like, boost, follow or quote request, or a `Delete` of the
  quoting post or of the account, takes the item out of any digest not yet sent. A message
  already sent as it arrived cannot be recalled.

A user with no email address gets none of these. The
[dashboard](admin.md#the-dashboard) says so when they sign in.

The Waiting for review message holds the comment, the post it is on, and
approve, spam and delete links that work without a login. The server sends
nothing about a comment that Akismet filed as spam or told the site to
discard. It sends only about comments that wait for a person. A webmention
whose source carries replies from other pages sends one message: the first
new entry, then each carried reply with its own three links.

Each link opens a small page with a button. Only the button acts.

An approval is for the words the moderator saw. A webmention, a fediverse reply
or an edit can change while it waits. The approve link in a message is for the
words in that message, and the Approve button is for the words beside it. When
the comment says something else by then, or its author has another name, link or
picture, it is not approved:

- The page behind the link says that the comment has changed, and shows the new
  words with an Approve button for them. The link is not used up.
- The Comments screen says the same above the list, which has the new words.

A link that was used offers no button. Its page says that it was used, whatever
the comment says now.

Spam and delete act whatever the comment says now.

An approve link sent by a version before this check does not say which words it
is for. It still approves a comment from the form, because those words do not
change. For a webmention or a fediverse reply, the page asks the moderator to
read the words again and approve them there.

When the words of a waiting comment change, the moderators get a new message
with new links. One comment, its edits included, sends at most five Waiting for
review messages in 24 hours. Later changes are in the queue and in the digests,
but send no message. The count starts again when the server restarts.

Why: mail readers, spam filters and corporate link scanners fetch the URLs in a
message automatically. If opening a link moderated a comment, a mail gateway
could delete this site's comments without anyone knowing.

Each link:

- is signed, not stored
- is bound to one action on one comment
- lasts a week
- is spent the first time it is used

The signing secret is `data/notification-secret`, so a link keeps working
across a `geekity rebuild`.

Commenters get reply notices. The form offers "email me when somebody replies
to this", but only on a site that can send mail. Ticking it stores
`notify: true` beside the commenter's address in the post's file in
`data/comments/`.
The site never renders the address or the flag: not on the page, not in the
JSON or Markdown representations, and not in the comments feeds.

When a reply to that comment is **approved**, and the comment is approved too,
the server sends one message with the reply in it and an unsubscribe link at the
bottom. Unsubscribing applies to
the whole site, by address. The address goes into `data/comment-optouts.json`,
and the site never emails it about replies again. The comments are not changed.

### One message an hour instead of one a comment

An event set to an hourly or a daily digest on Settings > Notifications sends
one message per user instead of one per item. The setting is per user, and each
event has its own default, listed in the table above.

- An **hourly** digest goes out at most once an hour for each event.
- The **daily** digest goes out once a day, at the **Daily digest time** on
  Settings > Email. The default is 08:00, in the site's time zone. Everything a
  user takes daily is in that one message.

If the server is down at the daily digest time, it sends the digest when it is
back. If you change the time to one that has already passed today, and the
digest has not run since that time, the digest goes out within a minute. If you
move the time later on a day when the digest has already run, it runs again at
the new time. A site
that has never run a daily digest sends its first one at the next daily digest
time.

On a digest, a comment entering the queue sends nothing. Instead, when a
digest is due, the server sends one message that lists every item **still waiting**.
Each item has its own approve, spam and delete links. The server builds this
part of a digest from the queue as it is at that moment, not from a list of
events. An item that someone moderated in the meantime is not in it, and no
separate queue has to survive a restart.

Every other batched notice is something that happened, not something waiting,
so the server writes it to `data/notification-log.json` when it happens, once
for each user who takes that notice in a digest. A digest lists what that log
holds for the user and then crosses the user off those items. The log is a
file, so a restart neither loses an item nor sends it twice. An item recorded
twice under the same key is listed once, and an item taken back before the
digest goes, such as an undone like, is not listed. Items are kept for a week.

When several of a user's notices are due at the same time, they go out in one
message, one part for each notice. A user with nothing in any due notice gets
no message. The hour of an hourly notice starts only when a digest for that
notice is sent, so after a quiet hour the first thing that happens goes out at
the next check.

A digest lists up to a hundred items for each notice. A longer queue, such as a
spam wave that Akismet let through, ends with a line that counts the rest and
points to `/admin/comments`. For other notices, the next digest lists the rest.

The server records when each user last got a digest of each notice, and when the
daily digest last ran, in `data/notification-digests.json`.

- It is a file, not a database row, because decision-9 lets a site delete the
  database whenever the site is stopped. A lost timestamp would skip a window
  or send a digest twice.
- It is a separate file, not a field in `data/users.json`, because that file
  records who may sign in. A timestamp rewritten every hour is bookkeeping, not
  data about the user.

Digests do not affect reply notices to commenters. Each reply notice is one
message about one reply, sent when the reply is approved.

With no mail configured, none of this runs and nothing breaks:

- The form does not offer the reply checkbox.
- The server sends no notices.
- No digest runs.
- The moderation screen is the only notification, as before.

Notices are per user and keyed by event name. To add one, such as a digest of
failed deliveries, add one entry to the registry in
`src/site/notification-preferences.ts`. Its checkbox appears on Settings >
Notifications automatically. An entry with `batched: true` also gets the
frequency select and names its `defaultMode`. A batched event other than
Waiting for review reaches the digest through the notice log: the code that
sees it happen calls `recordNotice` from `src/notifications/notice-log.ts`, and
`withdrawNotice` when it is undone. An event a user has not set is at
its default, so turning one on for a site needs no visit to the page, and only
choices that differ from a default are written to `data/users.json`.

### Akismet

Akismet is the one checker the package ships. It is off until a site has a key.
The key is a credential. It is the secret `akismet.key`
[runtime setting](settings.md#runtime-settings), kept in `data/akismet.json` at
mode `0600`, beside the password hashes and the users' private keys. It is
never in `content/_data/site.json`, which is public, in git and published with
the site. The same file holds `akismet.status` and `akismet.checked_at`, the
last `verify-key` answer and when it was given.

A deployment can set the key in the environment instead, as
`GEEKITY_AKISMET__KEY`. That key is in effect whatever the file holds. The
panel says the key is set by `GEEKITY_AKISMET__KEY`, offers no box to type
over it, and refuses a key saved over it.

To connect Akismet, paste the key into **Spam checking** on
`/admin/settings/discussion`. The server checks the key with Akismet's
`verify-key` before it stores it. The panel then shows one of these:

- Connected
- "Akismet does not recognise this key"
- "Akismet could not be reached"
- Not connected

The panel never shows the key. It shows the last four characters of a stored
key, so you can tell which key is stored. **Check key with Akismet** asks
`verify-key` about the key in effect again, which is how a key from the
environment is checked. The **Remove key** button turns Akismet off.

The server reads the key on every call. A key saved on that screen filters the
next comment, and a removed key stops filtering at once. Neither needs a
restart.

A `commentChecker` in the config always takes precedence. The server builds the
Akismet checker only when the config names none.

Every comment and every incoming webmention that passes the form's age, the
rate limit and the honeypot goes to `comment-check` with these fields:
`blog`, `user_ip`, `user_agent`, `referrer`, `permalink`, `comment_type`
(`comment` or `webmention`), `comment_author`, `comment_author_email`,
`comment_author_url`, `comment_content`, `comment_date_gmt`, `blog_lang`,
`blog_charset` and, for a form submission, `honeypot_field_name`. The server
never sends fediverse replies to Akismet. They never reach the checker.

| Akismet says                              | What happens                                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `true`                                    | Filed as spam, where a moderator can still see it and change the decision.                     |
| `true` with `X-akismet-pro-tip: discard`  | Dropped without a queue entry.                                                                 |
| `false`                                   | The site's own rules decide: approved for a name and email approved before, pending otherwise. |
| `invalid`, a non-200, a timeout, no route | The same as `false`, and the failure is logged with whatever Akismet said was wrong.           |

The server does not treat `false` as approval. Akismet cannot cause a lost
comment. Every failure counts as no opinion, no opinion sends the comment to the
queue, and the server abandons a call after ten seconds.

When a moderator marks a comment as spam or not spam on `/admin/comments`, the
server posts `submit-spam` or `submit-ham` with the same fields, minus
`user_ip`, `user_agent` and `referrer`. A stored comment keeps only a salted
hash of the IP address.

### hCaptcha

hCaptcha is off until a site has both a site key and a secret. They are the
`hcaptcha.site_key` and `hcaptcha.secret`
[runtime settings](settings.md#runtime-settings), kept in `data/hcaptcha.json`
at mode `0600` and never in `content/_data/site.json`. The secret is a secret
setting. The site key is not, because every page that shows the challenge
prints it. The same file holds `hcaptcha.status` and `hcaptcha.checked_at`, the
result of the last check and when it was made, and `hcaptcha.refused_since`,
which is described below.

A deployment can set either value in the environment instead, as
`GEEKITY_HCAPTCHA__SITE_KEY` and `GEEKITY_HCAPTCHA__SECRET`. A value set there
is in effect whatever the file holds. The panel says which variable sets it,
offers no box to type over it, and refuses a value saved over it.

To turn it on, paste the site key and the secret from the
[hCaptcha dashboard](https://dashboard.hcaptcha.com/) into **hCaptcha** on
`/admin/settings/discussion`. The server stores them and then checks the pair
with hCaptcha's `siteverify`, sending the secret, the site key and a
placeholder token. Without a solved challenge, `siteverify` checks the site key
but not the secret, so a wrong secret shows up only when the first visitor's
form is checked. A pair that fails the check is stored all the same. The panel
then shows one of these:

- Connected: hCaptcha raised nothing against the site key
- Refused: hCaptcha named the site key or the secret, with `invalid-sitekey`,
  `invalid-input-secret`, `missing-input-secret` or `sitekey-secret-mismatch`
- Not checked: hCaptcha could not be reached, answered with an error status or
  did not answer in ten seconds
- Refusing forms: hCaptcha refused to check a visitor's form, and no form has
  passed since
- Incomplete: only one of the two values is set
- Not connected

The panel shows the site key and never the secret, not even part of it.
Leaving the secret box blank keeps the stored secret, so the site key can be
corrected without pasting the secret again. **Check with hCaptcha** checks the
pair in effect again, which is how values from the environment are checked.
**Remove hCaptcha** forgets both stored values.

The server reads both values on every call, so a pair saved or removed on that
screen takes effect without a restart.

While a pair is stored and hCaptcha has not refused it, the contact form and a
stranger's comment form carry the widget, and the server checks each
submission's `h-captcha-response` token with `siteverify`. It sends the token,
the site key, the secret and the visitor's IP address as `remoteip`. The check
comes after the form's age, the rate limit and the honeypot, and before the
comment checker.

| The challenge says                                                                 | What happens                                                             |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Passed                                                                             | The submission goes on as if there were no challenge.                    |
| No token, a token over 16,384 characters, or hCaptcha rejects the token            | Filed as spam, and nobody is told. A checker's `discard` still drops it. |
| The token was solved on another host                                               | Filed as spam. The host is logged.                                       |
| hCaptcha answers with a 4xx other than 408 or 429                                  | Filed as spam. The status is logged and recorded.                        |
| hCaptcha names the site key or the secret, and the last check found the pair valid | Filed as spam. The code is logged and recorded.                          |
| hCaptcha names the site key or the secret, and the pair is Not checked             | No opinion: the same as no challenge. The code is logged.                |
| A 408, a 429, a 5xx, a timeout, no route, or an answer that is not JSON            | No opinion: the same as no challenge. The failure is logged.             |

A token over 16,384 characters is not sent to hCaptcha.

`siteverify` answers with the `hostname` the token was solved on. The server
compares it with the host of the [base URL](configuration.md) in effect. The
port and a leading `www.` do not count. A site that visitors reach on another
host as well has the forms sent from that host filed as spam. The server
compares nothing in these cases:

- `hostname` is missing, empty or `not-provided`, which is what hCaptcha sends
  under heavy traffic
- The base URL is a local one, such as `http://localhost:3000`
- The secret is hCaptcha's published test secret

hCaptcha does not accept `localhost` as a hostname. To try the challenge on a
local site, use the
[test keys](https://docs.hcaptcha.com/#integration-testing-test-keys), or add a
name to the hosts file and open the site on that name.

When hCaptcha answers with a 4xx other than 408 or 429, or names a pair that was
found valid, the site key or the secret can be wrong. A check of the pair cannot
see a wrong secret, so the server does not check it again. It stores the time of
the first such answer as `hcaptcha.refused_since`. The hCaptcha panel then shows
Refusing forms, and the dashboard shows a warning. Both go away when hCaptcha
next accepts a token, or when the pair is saved again.

A visitor with JavaScript off sends no token, so their comment or message
lands on a spam list, not in the queue or the inbox. A pair that a check on
Settings > Discussion marked Refused turns the challenge off, because a widget
drawn with a bad site key never produces a token. Signed-in commenters,
webmentions, fediverse replies and moderator replies are never challenged.
Dev mode does not hold the `siteverify` call.

A site can set a challenge of its own as `formChallenge` in its config, which
takes precedence over the stored pair. See
[Configuration](configuration.md).

## The contact form

A page with `contact: true` in its front matter renders a contact form under its
content, with fields for name, email, subject and message. The pages editor
offers it as a **Contact form** checkbox. The key works wherever it is written,
so a theme that includes `partials/contact-form.njk` in its post layout gets a
form there too.

Without hCaptcha, the form has no script and works with JavaScript off. With
hCaptcha on, the page loads hCaptcha's script, and a message sent with
JavaScript off is still stored, on the Spam list. The form posts to
`/_geekity/contact`. When the server stores a message, it redirects back to the
page with `?contact=sent`, which shows a thank-you in place of the form. A
refresh does not send the message twice. The size limit and the content types
are the ones the comment form has: urlencoded or multipart, and `413` for a
body longer than 256 KiB, with nothing stored or sent.

**The destination address never appears in the HTML.** The server reads the
contact address when a submission arrives. The address is not in any render
context, so no theme can print it and no form carries it.

### Where a message goes

| Where                               | What                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `data/contact/<id>.json`, mode 0600 | Every message, written **before** anything is emailed.                      |
| The `contactEmail` setting          | Where the `contact-message` email is sent, reply-to the sender.             |
| `/admin/messages`                   | The inbox: read, mark read, delete. The dashboard carries the unread count. |

`contactEmail` is on the Settings screen under Email. If it is empty, the server
uses the first admin with an email address, sorted by username. A new site with
a mail credential takes messages with no change to the field.

The server writes the file first and sends the mail after the redirect. If the
provider is down, the key has expired or the address bounces, only the
notification is lost, not the message. **With no mail configured at all, the
server still stores submissions and shows them on the Messages screen**. That
screen is the notification, as `/admin/comments` was before the site sent email.

Messages are under `data/`, not `content/`, because they hold the sender's
address and are not for publication. No SQLite index covers them. The screen
reads the directory to sort it anyway, and an index would be a second copy to
keep in sync. Each message is one JSON file, named by an id that begins with the
instant it arrived, so `ls` lists the inbox in order. Deleting a message on the
screen deletes its file.

### What is in a message file

```json
{
  "id": "20260920T120000000Z-1a2b3c4d",
  "received": "2026-09-20T12:00:00.000Z",
  "status": "received",
  "read": false,
  "page": { "slug": "contact", "permalink": "/contact/", "title": "Say hello" },
  "from": { "name": "Ada Lovelace", "email": "ada@example.com" },
  "subject": "About the analytical engine",
  "message": "It is a lovely machine. Please write back.",
  "addressHash": "9f2c…"
}
```

`addressHash` is the same salted hash a comment keeps, with the salt in
`data/comment-salt`. A run of submissions from one machine is visible across
comments and messages, and the visitor's IP address is never stored.

### The defences in front of it

A message passes the same five defences as a stranger's comment, in this order,
from the same modules. Only the rate limit counts in a different way.

| Defence             | What it refuses                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| The form's age      | Submitted under three seconds after the page loaded, or from a form rendered more than a day ago.                   |
| The rate limit      | Five messages from one address, each within ten minutes of the one before. The next is a 429, and the wait doubles. |
| The honeypot        | A hidden field labelled to be left empty. A message that filled it goes to the Spam list, with the usual thank-you. |
| The challenge       | The `formChallenge` seam. With an hCaptcha pair stored, that is [hCaptcha](#hcaptcha). It refuses nothing itself.   |
| The comment checker | The `commentChecker` seam, told `comment_type: contact-form`. With an Akismet key stored, that is Akismet.          |

A checker's `discard` stores nothing. Its `spam`, a filled honeypot, or a
missing or failed challenge answer, **stores the message** on the Spam list of
the Messages screen, and sends no email. Why: a false positive on a contact form
loses someone's message, which is worse than a spam list to check. If a checker
is down or throws, the server treats it as no opinion and stores the message as
it would with no checker.
