# Federation

**Every user is an ActivityPub actor**, served by [Fedify] at their author URL.
`{baseUrl}/author/{username}/` is the archive in a browser. To a peer that asks
for `application/activity+json`, the same URL is the `Person`. A post's
permalink works the same way: it is both the page and the object.

The actor's collections are children of that URL: `inbox/`, `outbox/`,
`followers/` and `following/`. The instance-wide shared inbox is `/inbox/`.
`author` and `inbox` are reserved top-level paths. If a settings field could
move an actor id, every server holding the old id would see a different
account.

There is no site actor. A post is announced by the actor of the user that its
`author` names. That user's `outbox` is their archive as activities, and the
post's followers are that user's followers.

Fedify's stores have defaults for a single process. Set `federation` to
replace them when a site outgrows them:

| Field                    | Default                                     | Meaning                                                                                                                                                                                                           |
| ------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kv`                     | `MemoryKvStore`                             | Fedify's cache and idempotence store. Nothing that has to survive a restart lives in it.                                                                                                                          |
| `queue`                  | `SqliteMessageQueue` in `data/queue.sqlite` | The delivery and inbox queue. `null` means no queue: activities are handled and delivered inside the request that carried them, with no retry. See [The message queue](#the-message-queue).                       |
| `allowPrivateAddress`    | `false`                                     | Whether Fedify may fetch private and loopback addresses. Leave it off: turning it on removes an SSRF guard, and Fedify then fetches the JSON-LD contexts it does not bundle. It exists for tests.                 |
| `deliveryTimeoutMs`      | `30000`                                     | How long one delivery POST is waited for before it is recorded as `failed`.                                                                                                                                       |
| `citedReadWaitMs`        | `30000`                                     | How long a new post's `Create` waits for a page it cites that is still being read, so it goes out with the page's name. After that it goes out with the host form, and an `Update` follows once the page is read. |
| `inboxActivitiesPerHost` | `1000`                                      | How many activities one host may deliver in ten minutes. See [How much another server may deliver](#how-much-another-server-may-deliver).                                                                         |

The CMS owns the followers, the inbox log and the refused notes. They are files
the site publishes (decision-9):

| File                                                 | Contents                                                                                                                                            |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content/_data/federation/{username}/followers.json` | One object per follower of that user: actor id, inbox, shared inbox, handle, name, icon, profile URL and follow time. Oldest follow first.          |
| `content/_data/federation/inbox/{yyyy}-{mm}.jsonl`   | One compact JSON-LD activity per line. In front of each activity are the `receivedAt` time the log stamped and the `recipient` it was addressed to. |
| `content/_data/federation/refusedNotes.json`         | The id and the author of each fediverse reply a moderator deleted, so it does not come back. For a deleted edit, also the edit's key.               |

The inbox log is one chronological record of what this server received, so it
is not split per user. Each line names its recipient. The line of a reply or a
quote also has `review`, which says whether it shows or waits; see
[Fediverse replies that wait for review](comments.md#fediverse-replies-that-wait-for-review).

An activity is one line. When it is delivered again, in the same month or a
later one, the first line stays and no other is written. Two activities are the
same when they have the same id and the same actor. Two with no id are the same
when they have the same type, actor and object. A note has one `Create` from its
author, whatever the ids of the activities.

A new activity is added at the end of the month's file and flushed to the disk
before the site goes on. The rest of the file is not read or written, so the
cost does not grow with the month. The site reads the log line by line, so a
month can be of any size.

A crash or a full disk can cut the last line short. A last line that has no
newline after it and does not end in `}` is left out when the site starts, and
the next activity of that month takes its place. White space and commas at the
end do not count. The warning names the file and shows the start of the line.
Any other line that is not JSON, such as a last line with a comma after the
activity, stops the boot with an error that names the file and the line. The
site never removes such a line.

The files are in git beside the posts. An Eleventy build of the same content
directory sees the followers as `federation.{username}.followers` and the log as
`federation.inbox`.

A new user cannot be called `inbox`, because the log has that directory. A user
who had the name before it was refused keeps it. Their files stay in that
directory, beside the log.

- A `Follow` appends to `followers.json`.
- An `Undo(Follow)`, or an account's `Delete` of itself, removes the entry. An
  `Undo` can carry the `Follow` or name it by id. It removes the sender's follow
  of the one user the `Follow` named.
- A like, a boost, or a reply of something here appends a line to the inbox log.

### What the inbox log keeps

The log keeps what has to do with this site. A relay, or a server that sends
more than it was asked for, can deliver activities about other people's posts.
They are answered 202 like the rest, and nothing is logged:

- A `Like` or an `Announce` is logged when its object is this site's. That is
  any URL at the site's own host, so a post that is unpublished or deleted
  counts too. It is also a post that kept an id from another site, any id the
  site has sent a `Delete` for, and a reply or a comment in a conversation here.
- A `Create` is logged when its note answers something, quotes something of
  this site's, or is addressed to or mentions somebody here. When a `Create`
  names its note by id alone, the site reads the note first. See
  [Whose activity it is](#whose-activity-it-is).
- An `Undo` of a like or a boost is logged when the like or the boost was, or
  would be. An `Undo` that names it by id alone is always logged.
- An account's `Delete` of itself is logged when the site has something of the
  account: a follow, an activity in the log, a stored comment or an approved
  quote. Servers send these for every account that is deleted, and most are
  about accounts the site never dealt with. A `Delete` of a note is always
  logged.
- An `Update` is not logged. It changes the words of the note it is about, or
  waits for review. The note's line in the log takes the date of the edit as its
  `updated`, also when the edit waits or is refused, so its words can be older
  than its date. A note that arrives with an `updated` in the future is logged with
  the time of its arrival as its `updated`. See [Edits](comments.md#fediverse-replies-that-wait-for-review).
- Every other activity the inbox handles is logged.

A reply can arrive before the reply it answers, so a reply to something the site
does not know is kept until that arrives. The site keeps 2,000 of these. When
there are more, it drops the oldest 500 or so from the log.

### Undo and Delete

An `Undo` or a `Delete` counts whether it arrives before or after what it takes
back. Only the account that sent an activity or wrote a note can take it back.

When the `Undo` or the `Delete` arrives first, its line in the log is what the
site remembers it by. The `Follow`, `QuoteRequest`, reply, quote, like or boost
that arrives later is answered 202 and is not logged. No follower is added and no
approval is given. This is also true after a restart, and when an activity that
failed is tried again. Activities are matched by id, so a new `Follow` with an id
of its own counts.

An `Undo` can carry a like or a boost that has no id. It then takes the sender's
likes or boosts of that object out of the log, and the sender can like or boost the
object again. Such an `Undo` has no effect on a like or a boost that arrives after
it, because nothing says that it is the same one. This is also true when the same
`Undo` arrives a second time.

Misskey and some others give every `Follow` of one account by another the same id.
When such an id comes back more than a day after the last `Follow` with it, that is
a new `Follow`. Its line takes the place of the old `Follow` and `Undo` lines. When
the log has only the `Undo`, the day counts from that. The same is true of a like or
a boost whose id comes back after its `Undo`. Misskey also gives every
`Undo` of such a `Follow` the same id, so the site handles an `Undo` each time it
arrives.

An `Undo` can carry a `Follow` that the log does not have. It then ends the sender's
follow of that user, even if it is late and the sender has followed again since. The
site cannot tell which came first, and must not go on sending posts to somebody who
unfollowed. When the same `Undo` arrives again, the log has the first one, so a
`Follow` that came after the first one stands.

The site keeps 2,000 `Undo` and `Delete` lines that take back nothing in the log.
When there are more, it drops the oldest 500 or so. It does this when an `Undo` or a
`Delete` arrives, and at its start before it serves. A line that takes something
back is never dropped, and an account's `Delete` of itself is not counted.

When an account deletes itself, the site takes away everything it has from that
account:

- its follows
- its lines in the inbox log, so its likes, boosts, replies and quotes
- its comments and the edits that wait for review, approved and imported ones
  included
- the approvals of its quotes

The account's `Delete` stays in the log as one line with the account's id and
nothing else about it. The older lines stay in the git history. If the server
stops before all of this is done, it finishes at its next start. A log from an
earlier version that holds such a `Delete` has the account's older lines removed
at the first start.

An account can come back under the same id. What it sends after its `Delete` is
kept. A post that arrives after the `Delete` but was published before it is not. The
site does not remember the `Delete` of an account it has nothing of, so a post of
that account that arrives later is kept, whatever its date. A comment imported after
the `Delete` stays if its date is later than the `Delete`.

An activity larger than 256 KiB as JSON is not logged whole. The site keeps the
properties it reads: the ids, the types, the dates, what the note answers and
quotes, the first ten addressees, and the note's URL, name and content. The limit
is 262,144 bytes and covers the whole activity. A character takes one byte in
English and three in most Asian scripts. When it is still too large, the content
is cut short and ends in an ellipsis. The page and the comments feeds show the
shortened reply, with the link to the original. A long article that answers a
post here is therefore still a reply here. An activity whose ids alone are over
the limit is not logged.

### How much another server may deliver

One host may deliver 1,000 activities in ten minutes. After that the site
answers 429 with a `Retry-After` header until the ten minutes are over. Mastodon
sends the activity again later, so a burst from it is delayed and not lost. Some
servers do not try again after a 429, and an activity they send past the limit is
lost. Set `inboxActivitiesPerHost` in the `federation` config to change the
number.

- The host is the one in the id of the account that sent the activity. An
  activity counts after its signature is verified, so no server can use up what
  another may send. A delivery that fails verification is refused with a 401 and
  does not count.
- The hosts under one domain, such as `a.example.com` and `b.example.com`, may
  together deliver five times as many. The domain is the last two parts of the
  name.
- The personal inboxes, the shared inbox and a plugin's inboxes count together.
  An activity delivered twice can count twice.
- An activity with no `id` is answered before it is counted. Past the limit it
  is dropped.
- The counts are in memory, for at most 4,096 hosts, and start again when the
  site does. The admin and the command line are not counted.

### Whose activity it is

After a delivery is verified, the site reads the sender's actor document for
its inbox, name and picture. It uses the document only when its `id` is the
`actor` of the activity. A redirect is followed, but the document at its end
must still have that `id`. When the `id` is different:

- A `Follow` adds no follower and a `QuoteRequest` adds no approval. The inbox
  logs the activity and sends no answer.
- The site stores no profile. The page and the notices name the sender from
  the actor URL, or from the profile the site already holds.

The same rule holds when a post likes, reposts or answers a fediverse post. The
site reads the author's actor document only from the account the post is
attributed to. When the document has another `id`, the activity is not
addressed to that author, and the page names nobody.

A `Create` counts as a reply or a quote only when the note belongs to the
account that sent it. The note must be in the activity, its id must be on the
sender's own origin, and its `attributedTo` must name the sender. The inbox
does not log a `Create` that carries any other note. The same rule applies to
lines already in the log when the site reads them.

A `Create` can name its note by id alone. The site then reads the note from the
sender's server and handles the `Create` as if it carried the note, so the reply
shows or waits for review. The request is signed as the site's first account and
may take 30 seconds. The note must have the id that was named, belong to the
sender and be public. Otherwise nothing is logged.

- The site reads nothing when the `Create` is not public, when the sender has
  taken the note back or when a moderator has deleted it. It reads nothing on
  another server than the sender's, or from itself.
- When the site already has the note from the sender, it uses that copy.
- When the sender's server answers that it does not serve the note, or the note is
  on another server, the `Create` is logged as it is. It is not shown and gives
  its sender no rights over the id. When the sender later sends a `Create` of the note
  and the site can read it, the new line takes the place of the old one.
- When the read fails in any other way, the inbox tries the `Create` again later.

The site publishes its content directory, so the inbox log holds only what its
sender made public:

- A `Create` is logged, shown and counted only when `to` or `cc` of the note or
  of the activity names the public collection. An unlisted post does. A direct
  message, a followers-only reply and a note with no audience do not. The site
  answers 202 to those and keeps nothing: no log line, no comment, no profile
  and no notice.
- The public collection has three spellings, and each counts:
  `https://www.w3.org/ns/activitystreams#Public`, `as:Public` and `Public`.
- Every other activity is logged whoever it is addressed to. Mastodon sends
  likes, follows, undos and deletes with no public audience. When such an
  activity embeds an object that is not public, the log keeps the object's id,
  type and actor and leaves out its words.
- When an author edits a public reply and the edit is not public, the reply
  leaves the page, the moderation queue and the log, unless the site has a later
  edit of it. When an author makes a
  private reply public, the reply shows only after its server delivers it again
  as a `Create`, or the reply backfill reads it.

A log written by an earlier version can hold lines that are not public. The
server does not change them. It leaves them out of its index, so no page, feed,
count, admin screen or `inbox_search` result has them. At its next start it also
deletes the comments it made from them. The lines stay in the log file and in
the git history. To remove them, delete the lines from the `.jsonl` file by hand
and restart the server.

The first account to use a note id owns it. Only the owner can withdraw the
note with a `Delete` or an `Undo`. Only the account that sent a like or a boost
can undo it.

The inbox log identifies an activity by its `id` and its `actor` together. When
two accounts use the same activity id, the log keeps both activities.

A reply or quote from an account the site does not know may also wait for review
before it shows, and so may an edit. See
[Fediverse replies that wait for review](comments.md#fediverse-replies-that-wait-for-review).
Likes, boosts, quotes and new followers can each send users an email; see
[Being told about one](comments.md#being-told-about-one).

An inbox reads a delivery of up to 1 MiB (1,048,576 bytes) and answers 413 to a
larger one. This applies to the personal inbox, the shared inbox, and a plugin's
inbox whose path ends in `/inbox` or `/inbox/`.

The site does not fetch JSON-LD contexts. It holds the contexts that Fedify
bundles, which cover ActivityStreams, the W3C security vocabularies, Mastodon,
GoToSocial and Lemmy, and one for the LitePub servers, Pleroma and Akkoma. Any
other context reads as the security vocabulary, `https://w3id.org/security/v1`.
An actor whose `publicKey` comes only from such a context can therefore still
be verified. The site drops the other properties that only that context
defines, and reads the rest.

The WordPress plugin's own inbox is the exception. It reads a delivery with
Fedify's default loader, which fetches a context that Fedify does not bundle.

### Deliveries that are refused

A delivery whose HTTP signature does not verify is answered 401 and is not
logged in the inbox log. The server writes one warning for it instead. This
applies to the personal inbox, the shared inbox, and a plugin's inbox, such as
the WordPress compatibility inbox:

```text
Refused an inbox POST to /inbox/: key not fetchable (HTTP 410); keyId=https://remote.example/users/ada#main-key actor=https://remote.example/users/ada type=Delete id=https://remote.example/users/ada#delete
```

One unverifiable delivery is accepted: an account's `Delete` of itself, when
its server answered `410 Gone` for the key, and the key is in the account's own
actor document. The key went with the account, so its signature cannot be
checked, but nobody else can make that server say the account is gone. The
site answers 202 and takes away what the account sent, as
[Undo and Delete](#undo-and-delete) describes. The line in the log has no
activity id, because nothing else in the delivery could be checked.

To verify a signature, the site fetches the sender's key. The fetch is signed:
by the inbox's owner at a personal inbox, and by the site's first account at
the shared inbox. A plugin's shared inbox may sign as another of the site's
users. A server in authorized fetch mode answers an unsigned fetch with a 401,
and Fedify remembers a key it could not fetch for 10 minutes, so
one unsigned fetch would refuse that sender at every inbox. The signature names
the key id the actor document publishes, which for a user with a
[stored actor id](#a-users-stored-actor-id) is under that id. With
`allowPrivateAddress` on, a personal inbox names a key id under its own path
instead, which such a server refuses for that user.

The reason is one of these:

- `key not fetchable`, with the HTTP status or the error.
- `date out of range`, with the `Date` header or the signature's `created`
  time. The limit is one hour from the server's time.
- `signature mismatch`.
- `no signature`.

Many refusals are expected. For example, an actor whose account was deleted
signs its `Delete` with a key that is gone, so the key fetch returns 410. The
server logs only the first refusal from a keyId in five minutes. A refusal
without a keyId is counted by its actor instead. When the five minutes are
over, one line gives the number of refusals it did not log.

The log names at most 1,000 senders at a time. When more are refused, one line
says so, and the refusals of the others are only counted. That count is logged
after five minutes too.

Each value in a line comes from the request. The server removes control
characters and invisible formatting characters from it, and cuts it at 200
characters. A value that was cut ends with `…`.

### The index and the keys

Each write updates the SQLite index in the same step, behind a lock on the
file, so the file and the index always agree. A command such as `geekity resend`
is a process of its own, so the lock is a file beside the one it protects, such
as `followers.json.lock`, and both processes keep to it. The followers, the
quote approvals and the inbox log are flushed to the disk before a change
counts, so a power cut leaves the old file or the new one. The `followers` and `ap_inbox`
tables are only an index. Every boot empties them and reads them back from the
files. You can therefore edit `followers.json` by hand and restart, and
deleting the database loses nothing. A follower whose `actorId` or `inboxId` is
missing, or whose `actorId`, `inboxId` or `sharedInboxId` is not a URL, stops
the boot with an error that names the file and the follower. A follow with
such an id is not recorded. When `content/_data/federation/` or its `inbox/`
directory exists and cannot be listed, the boot stops with the error and the index
keeps its rows. The rebuild calls
`cms.admin.replaceFollowers` and `replaceInboxActivities`.
`rebuildFederationIndexes({ admin, contentDir })` is the rebuild itself.

The delivery outcomes stay in SQLite as a cache of what happened. The
activities are not stored. The site rebuilds them from the posts' files when it
needs them again.

The CMS also owns each user's key pairs. A site cannot regenerate them, so they
live in files:

- One JWK per algorithm per user, under `dataDir/keys`: `ada.rsassa-pkcs1-v1_5.jwk`
  and `ada.ed25519.jwk`.
- Each file is written `0600`, in a `0700` directory.
- Each file holds only the private key. The public half is derived from it.

The site generates the keys on the first request that needs them and reads
them back on every request after that. The actor publishes the RSA key as
`publicKey` at `{actor}#main-key`. A peer verifies an HTTP Signature with that
key. The actor publishes both keys as `assertionMethod` multikeys at
`{actor}#multikey-0` and `#multikey-1`.

If a key file exists but does not import, the boot stops with a message that
names the file. This is deliberate. A replacement key would give the site a new
identity, and every follower's cached public key would stop verifying. Fedify's
own fallback, an actor document with no `publicKey`, is worse, because peers
cache it. Restore the file from a backup, or delete it to request a new key on
purpose.

Each queued delivery carries a copy of the private keys it is signed with. When
the server starts, it removes every unhandled message signed with a key that no
file in `dataDir/keys` holds now. To retire a compromised key, replace or
delete its file and restart the server: deliveries and retries signed with the
old key are not sent. Their rows read `unknown`.

### Remote profiles

The site refreshes what it holds of a remote account in the background:

- When the account's server sends an `Update` of the actor.
- Every seven days, in a sweep that runs when the site starts serving and every
  six hours after that. An account that could not be read is tried again on the
  next sweep.

A refresh fetches the actor document. It rewrites the name, handle, picture,
profile URL and inboxes in `followers.json` for a follower, and the stored
profile for anyone else. It keeps the time of the follow.

A name is stored as one line of at most 200 characters, without control or
direction characters. An account that publishes an empty name is shown by its
handle. A handle is made only from a username of at most 200 letters, digits,
combining marks, dots, dashes, underscores, tildes and plus signs. For any other
username the site stores no handle.

## The message queue

Fedify queues every outgoing delivery, every inbox activity and every retry it
schedules. By default the queue is a `SqliteMessageQueue` from
`@fedify/sqlite`, in the table `federation_messages` of `data/queue.sqlite`
(decision-57). The file is apart from `data/geekity.db`, so `geekity rebuild`
does not touch it.

- A delivery that waits in the queue, and a retry Fedify scheduled for later,
  survive a restart, a crash and a reload. The server sends them when it
  starts.
- Only a running server takes messages from the queue. A CLI command that
  queues a message leaves it there, and the server takes it within 5 seconds.
- On a reload under `geekity serve`, the old server stops taking messages,
  finishes the ones it holds, and leaves the rest for the new server. No
  message is handled by both.
- A message stays in the file while a server handles it, in the table
  `federation_messages_in_hand` with the process that holds it. When a server
  is killed or crashes, the next one puts its messages back and handles them
  again. It leaves a message that another running process on the same host
  still holds, and looks again every 5 seconds until that process finishes the
  message or ends. The numbers of waiting messages that `federation_status`
  and an export report include the messages being handled.
- A message that is handled again can repeat work that was already done. A
  repeated inbox activity makes no second record: a repeated follow is still
  one follower and one line in the log. If the process ended after it recorded
  the activity and before it sent the notice about it, that notice is not
  sent. A repeated delivery sends an activity with the same id, which its
  inbox can recognise.
- A message is put back at most 5 times. If the server ends once more while
  handling it, the next start removes the message and logs a line that names
  it, so one message cannot keep the site from running. A delivery given up
  this way reads `unknown` on the federation screen, and you can resend the
  post there.
- The activities about one post reach an inbox in the order they were queued,
  and so do the activities sent to one relay. A delivery that failed and waits
  for a retry stays ahead of the later ones for the same post and inbox. Those
  wait until the retry is sent or Fedify gives up on it. Deliveries to other
  inboxes do not wait. A queue passed as `queue` keeps the order that queue
  gives.
- To keep that order, the queue locks a post and inbox, or a relay, while a
  delivery to it is being sent. A server that starts removes the locks a
  stopped server left, before it takes any message, so a process that died
  mid-send does not hold back the later deliveries on that lock. On a reload, a
  send the old server still holds after the drain's 10 seconds keeps its lock.
  The later deliveries on that lock wait until the old server finishes the send
  or ends. If it ends first, the new server puts the delivery back ahead of
  them.
- While dev mode is on, the server drops each outgoing delivery it takes from
  the queue and records it in `data/dev-mode.jsonl` as held. It also deletes
  the delivery's `queued` or `retrying` row, as a held delivery has no row. A
  `data/` copied from a live site can hold deliveries that are still waiting.

The file is mode `0600`, and so are its `-wal` and `-shm` files. A waiting
delivery holds the activity, the inbox it goes to and the private key it is
signed with. The server opens the file with `secure_delete`, so a message it
has handled is overwritten rather than left in a free page. An inbox activity
waiting to be handled holds what the peer sent. You can delete the file while
the site is stopped. The waiting deliveries and retries are lost, and nothing
else.

A queue passed as `federation.queue` replaces this one, and is never paused,
durable or not. A server that stops sends everything it queued for now before
it exits. What happens to its scheduled retries depends on the queue: an
`InProcessMessageQueue` loses them.

## Delivery

Publishing a post federates it. The delivery service listens to the index, so
a post edited on disk reaches the followers in the same way as a post saved
through the editor. An edit that does not change `updated` is sent with the
time of the `Update` as the object's `updated`, because Mastodon applies an
`Update` in full only when `updated` is later than the edit it holds. Each
`Update` id carries the time it was built, so an edit back to an earlier text
is a new activity:

| What happened to the post                                                    | What the followers get    |
| ---------------------------------------------------------------------------- | ------------------------- |
| became published, whether written live, undrafted or restored from the trash | `Create` of its object    |
| edited while published                                                       | `Update` of its object    |
| drafted, trashed, or its file deleted                                        | `Delete` of a `Tombstone` |

An `Update`, a `Delete`, or the `Undo` of a like or a repost goes to the post's
current audience and also to every recipient the delivery log recorded for the
post's object id. The current version's audience can be narrower than the set
of servers that hold a copy. A relay receives no `Create` of an unlisted post,
but it still holds the public version. An account whose mention was edited out
still holds the version that mentioned it. Each of these earlier recipients is
sent to the inbox the log recorded for it, and the outcome is recorded against
its actor id as for any other recipient.

Only posts federate. Pages and [wiki pages](content.md#wiki-pages) are never
delivered and are not in the outbox.

A full scan delivers nothing, and that includes the boot scan. A rebuilt index
reports the whole archive as new. Deleting `data/geekity.db` must not announce
the archive again.

A post's ActivityStreams object id is its permalink, absolute on the site's
base URL. One URL serves both audiences. A browser gets the page, and a peer
that asks for `application/activity+json` gets the post's object. A shared
link, a feed item, an object id, and a reply's `inReplyTo` all name the same
thing. The site mints another id only for a post that comes back after a
`Delete`. See [A post that comes back after a Delete](#a-post-that-comes-back-after-a-delete).

A reply's `inReplyTo` names what it answers only when the fediverse can find
it. A reply to one of the site's posts names that post's object id. When a
reply to another site is delivered, the CMS asks that page for its
ActivityPub object. If it has one, `inReplyTo` names the object's id. If it
has none, the reply is sent with no `inReplyTo`. Mastodon leaves a status
whose `inReplyTo` it cannot fetch out of every home feed and out of the
profile's posts, so a reply to an ordinary web page has to go out as a post.
The answer is kept in `content/_data/federation/replyTargets.json`, by the URL
the reply cites, so the object a peer fetches and the outbox say what the
delivery said. A reply that no delivery has looked up since the file was added
is served with its target's URL as `inReplyTo`. The same file keeps the answer
for the URL a like or a repost cites, which decides whether the post goes out
as a `Like` or `Announce` or as a post of its own.

Only a definite answer is kept: the object, or a 404, a 410, a document that
is not ActivityPub, or an actor. A timeout, a network error, a 401, a 403, a
429 or a 5xx is no answer. A delivery then uses the answer kept from before,
without the author's inbox, and the earlier recipients in the delivery log
still get it. With no answer kept, the delivery fails and its error is logged.
Nothing is sent and the post is not stamped, so the next save of the post or a
resend announces it.

A reply, a like or a repost is addressed to the author of the object it cites,
mentions them, and is delivered to their inbox. The author counts only when
their actor is on the same origin as the object. When the object's
`attributedTo` names an actor on another origin, the post goes out without an
author, as it does when the object names none.

The object is a `Note` or an `Article`, depending on the post's discovered
type. A post with no title, or whose text opens with its title, is a `Note`.
Any other post is an `Article`. Mastodon shows the two differently:

- An `Article` appears as its title, its excerpt, and a link, so it sends
  `name` and a `summary`.
- A `Note` appears as its `content` only. Mastodon would show a `summary` as a
  content warning, so a note sends neither `name` nor `summary`. If the note's
  text does not open with its title, the title goes at the top of its content.

Both types carry their text twice: `content`, and `contentMap` keyed by the
post's language. An `Article` also has `summaryMap` beside its `summary`. The
language is the post's `lang` front matter when it names one, and the site's
`language` otherwise. Clients can filter and translate by it. Mastodon reads a
status's language from that key.

Mastodon strips `img` from `content` and shows only attachments, so a post's
pictures are also `Image` attachments, each with its alt text as `name`. The
post's photos come first, then the images in its text. Every photo is
attached, because the photos are the post. A decorative photo has no `name`,
and a photo from another site has no `mediaType`, since the site cannot check
it. A review's item picture (a cover, a poster, album art) is attached before
the photos. A review's `content` opens with what it reviews and the rating, as
the page and the feeds say them. A text image is attached only when it is an
upload the library does not mark decorative. One from another site is left out. See [Alt text](media.md#alt-text).

An attached upload's URL carries a hash of its bytes, `?v=`, as its derived
sizes do. Mastodon keeps its own copy of an attachment and matches it by URL,
so a file replaced in the media library reaches a follower only under a new
URL, in an `Update` that the replace sends. See
[Replace a file](media.md#replace-a-file). The hash is part of the object a
peer fetches, but the server never compares objects across a restart, so the
first boot with versioned URLs sends nothing.

To choose the type for one post, set it in the front matter:

```yaml
activitypub:
  type: Note
```

The two values are `Note` and `Article`. For any other value, the site logs a
warning and sends the derived type. The CMS never rewrites the key. Changing it
on a post that was already announced sends an `Update`, but a remote server may
keep showing the post as it first arrived.

The first activity about a post writes one key into its front matter:
`activitypub.published`. It records that the post was announced, and when. It
decides between `Create` and `Update`, and a resend reads it. Restoring a
trashed post keeps it too.

The value is the post's date as the instant the `Create` gave as `published`. The
site adds the key as one new line and leaves every other byte of the file as it
was: comments, key order, quoting, other `activitypub` keys, and a `date`
written with no offset. A file whose `activitypub` key is not a block of
indented keys, such as `activitypub: { type: Note }`, cannot take the line. The
stamp then fails with an error that names the file, and the file stays
unstamped.

The site writes the key after it records the delivery rows and hands the
activity to the delivery queue. If dev mode holds the activity, or the send
fails before the activity is queued, the post stays unstamped. The next save or
resend then sends a `Create` again, not an `Update` that a peer without the
post would drop.

A save does not wait for delivery, so the key can arrive after the editor has
reloaded. The key goes into the post as it stands at that moment, so an edit
saved in the meantime stays in the file and goes out as an `Update`. The
editor's conflict check ignores a difference in `activitypub.published` alone,
and the next save keeps the key.

The site writes the key only when the file still holds the version the content
index holds. If the post was trashed, moved or deleted, or the file was changed
on disk and the index has not read it yet, the site writes nothing. The site
then handles the newer file as a change of its own. A resend reads the post when
its turn in the delivery queue comes, not when it is queued, so it sends an
edit, a move or a trash made while it waited.

If a post's file already names an `activitypub.id`, the post keeps that as its
object id for the life of the post. A post migrated from WordPress keeps the
`https://example.com/?p=813` that its followers, its replies, and its RSS
subscribers already hold. At that URL the CMS:

- serves the post's object on an ActivityStreams request
- redirects a browser to the permalink

The CMS names that URL in every `Update` and `Delete`.

The CMS writes an `activitypub.id` itself in one case: when you change a
published post's slug or permalink in the editor. A fediverse server cannot
rename an object it holds, so the URL the post is leaving becomes its stored
`activitypub.id`. Followers get an `Update` of the object they already have. A
peer at the old URL still gets the object, and a browser there is redirected to
the new permalink. The object's `url` is the new permalink. See
[Moved URLs](public-site.md#moved-urls).

### A post that comes back after a Delete

Mastodon keeps a `Tombstone` for every object id it receives a `Delete` for,
and it keeps it permanently. After that it drops any `Create` of that id, and a
search for the post's URL finds nothing, because the search fetches the object
through the same path. A post that federated again under an id the site had
deleted would reach no Mastodon server that saw the `Delete`.

The site sends a `Delete` when a post becomes a draft, is trashed, or has its
file deleted. It also sends one when an edit changes the post's object id, for
example when a permalink is changed by hand in the file: the old id gets a
`Delete` and the new id gets a `Create`. An edit that changes the post's
author does the same. A peer files a post under the actor that created it and
accepts an `Update` or `Delete` from that actor only, so the old author sends
the `Delete` to their followers, and the new author sends a `Create` to theirs
under a new id. A post whose `author` names a deleted user is sent by the
site's first account from then on. When the user is deleted, the site sends a
`Delete` of their actor, and a server that accepts it removes the copies the
user sent. No remaining actor can update or delete a copy on a server that did
not. So a post can come back under a deleted id in two ways:

- it is published again after a draft or the trash
- an edit moves it back to a permalink it had before

The site records every object id it sends a `Delete` for. When it announces a
post with a `Create` and the post's id is in that record, it federates the post
under a new id: the post's own id with a revision query, `?v=2`, then `?v=3`
after the next `Delete`, and so on. A WordPress id such as `?p=813` gets
`&v=2`. The object's `url` stays the permalink. The new id is the post's id
until the next `Delete`, so every later `Update`, `Delete`, pin, and outbox
entry names it. A resend of a post whose current id was deleted sends a
`Create` under a new id, not an `Update`.

A trashed post keeps its permalink until a live post takes it. The live post
then has the same natural id, so it is announced under the next revision, and
that revision belongs to the live post. A resend of the trashed post sends its
`Delete` under the id before that revision, never under the live post's id. A
retry of a failed delivery of the live post's id resends the live post.

The permalink route ignores the query, so the new id dereferences to the post.
An ActivityStreams request for the page URL answers with an object whose `id`
is the current id, and Mastodon then fetches that id. The page's
`<link rel="alternate" type="application/activity+json">` names the current
id too, and so does the `inReplyTo` of a reply post that answers the post. A
reply, like, boost or quote of any id the post has had reaches the post. One of
a revision the post never had, such as `?v=7` for a post that has only been
`?v=2`, reaches nothing.

#### Deleting a trashed post permanently

The site sends the `Delete` when the post is moved to the trash. A post whose
file was moved to `_trash/` while the server was stopped gets no `Delete`,
because the boot scan delivers nothing.

Deleting the post [permanently](admin.md#the-trash) sends nothing more. A
`Delete` that is queued or being retried does not read the file, so it is still
delivered. But the site can no longer resend it, or retry it after it has
failed, because both build the `Tombstone` from the file. Before you delete the
post, check the federation screen for failed deliveries.

While the post is in the trash, its URL answers an ActivityStreams request with
410 and a `Tombstone`. After it is deleted permanently, the answer is 404. The
record of deleted ids below keeps the post's id, so a new post at the same
permalink gets a new id.

#### The record of object ids

A post that was never deleted keeps its permalink as its id. Feed guids, the
`/replies/` keys, and the front matter do not change.

The record is `content/_data/federation/objectIds.json`:

```json
{
  "deleted": ["https://example.com/2026/10/hello/"],
  "reissued": {
    "https://example.com/2026/10/hello/": [
      "https://example.com/2026/10/hello/?v=2"
    ]
  }
}
```

`deleted` lists the ids a `Delete` went out for. The id is recorded before the
first POST, so a `Delete` that dev mode holds, or that has no inbox to go to,
is recorded too. `reissued` lists, for each post's own id, the ids it was
federated under since, oldest first. The last one is current. The file lives
with the content because the site cannot rebuild it: a rebuilt database must
not forget what the fediverse was told is gone. Do not delete entries from it.

A site that sent a `Delete` before it kept this file has it recorded only in
the delivery log, in `data/geekity.db`. Every boot adds the object id of each
`Delete` in that log to `deleted`, and writes nothing when there is none to
add. `geekity rebuild` deletes the database and the log with it, so a `Delete`
the file has not picked up by then is forgotten. Start the site once on this
version before a rebuild.

A file that cannot be read as JSON, or that is not shaped as above, is read as
empty, and the site logs a warning that names the file once. Pages and objects
are served under the posts' own ids in the meantime. The site does not write
over a damaged file, so every `Create` and `Delete` of a post fails, and logs
why, until the file is fixed.

One POST serves a whole instance, and the site prefers the shared inbox. The
site records the outcome per recipient, so an admin can see which recipient did
not get a post and send it again:

```ts
const report = await cms.delivery.resend('posts/2026-03-04-hello-world.md');
report?.deliveries; // one row per follower and relay: inbox, status, error, time
```

`resend` sends the post as it reads now. It does not repeat an earlier
activity. It builds the activity from the file when the post's turn in the
job comes, so a follower whose server was down receives the current post. A
`geekity resend --all` that runs for minutes reads each file again just before
it sends that post. The activity follows
the same table as a save:

- A published post that no follower has received is a `Create`, and the site
  stamps it.
- A published post that followers hold is an `Update`, under a new id.
- A draft or a trashed post is a `Delete` of a `Tombstone`.

`resend` takes the post's content path, not its slug. Two posts can share a
slug, for example a recurring title in different months. `resend` returns
`undefined` when there is no post at that path, and when the post was never
announced and there is nothing to withdraw.

A retry sends what each recipient missed. The `retry_deliveries`
[MCP tool](mcp.md) passes `resend` the recipients whose newest delivery failed
or has an unknown outcome, grouped by what they missed. A recipient whose
newest `Create` for the post failed, or has an unknown outcome, may never have
stored the post, and Mastodon drops an `Update` of a status it does not hold,
so it is sent the `Create` again, built from the post as it reads now, under
the `Create` id the other followers already have. A recipient for which a later
activity about the post failed is sent an `Update`. A recipient whose newest `Add` or `Remove` for the post failed is
sent the `Add` or the `Remove` for whether the post is pinned now, after the
`Create` or `Update` when it is owed one of those too. A resend with no
recipients, as the Resend button and `geekity resend` send, follows the table
above for every follower.

The site stores nothing else. For each activity it sends, SQLite keeps one
outcome row per recipient: the activity's id, type, object id and slug, the
inbox used, the status, the error, and the time. That cache may be empty.
The retention sweep deletes a row more than 30 days old when a later row of
the same activity type, for the same recipient and object, exists. The newest
row of each type for each recipient and object is kept, because an `Update` or
a `Delete` reaches earlier recipients through those rows and a retry reads
them.

- `cms.admin.lastDeliveryToObject(objectId)` returns the newest outcome for one
  post.
- `listDeliveries(activityId)` and `countDeliveriesByStatus(activityId)`
  report how one activity went with each recipient.

A status is one of:

- `sent`: the inbox accepted it. An inbox that answers with a `4xx` status and
  a [FEP-c180](https://w3id.org/fep/c180) problem of type
  `https://w3id.org/fep/c180#duplicate-delivery`, as tags.pub does for an
  activity it already holds, has it too, so that is `sent` and is not retried.
  Fedify keeps only the first KiB of a response body, so in a longer problem
  document the site looks for the `type` member in that part. The same rule
  applies to a relay's `Follow` and `Undo`.
- `queued`: it is in Fedify's queue and has not settled.
- `retrying`: its last attempt failed, and the queue will try again. The error
  says why the attempt failed, including the status code the inbox answered
  with.
  When the inbox answered with an HTML page, such as a Cloudflare challenge,
  the error keeps the status line and the page's title and drops the rest of
  the markup. A plain-text or JSON body is kept as it came.
- `failed`: Fedify gave up, with the error. Fedify gives up on an inbox that
  answers `404` or `410`, and on any other failure once its retry policy runs
  out. A send that throws before it reaches the queue is also `failed`. So is
  a POST that has no answer within `federation.deliveryTimeoutMs`, 30 seconds
  by default. Fedify cannot cancel the request, so the site stops waiting for
  it and records the failure, and the request ends on its own. So is
  an attempt whose queue handler throws, when the queue does not hand the
  message over again, as `data/queue.sqlite` does not. An inbox that is not an
  `http` or `https` URL is `failed` without an attempt, because Fedify would
  queue nothing for it.
- `unknown`: the row said `queued` or `retrying`, but the queue holds no
  message for it, so nobody saw how it ended. Versions before 0.43.0 never
  updated a `queued` row, so most of their rows end up here. A queue that loses
  messages leaves the same thing behind.

The site writes a `queued` row before it hands an activity to the queue. The
queue worker then writes the outcome of each attempt to that row. A site that
runs with `federation.queue: null` sends while the request runs, so it writes
`sent` or `failed` once the send returns. A delivery that dev mode holds before
it is queued is not recorded.

When the server starts, before it sends anything, it marks as `unknown` each
`queued` or `retrying` row that has no message in `data/queue.sqlite`. A site
with `federation.queue: null` has no queue, so all of those rows become
`unknown`. When the site supplies its own queue, the server cannot read it and
leaves the rows as they are. The federation screen counts `unknown` rows in
the Sent column, for example `0, 3 outcome unknown`. `retry_deliveries` sends
them again, like failed ones.

One capability is not supported: tombstoning a post whose file is deleted, as
opposed to trashed. With no file, there is nothing to build the `Tombstone`
from. A `Delete` queued before the file was deleted is still sent.

## Quote posts

Mastodon 4.5 lets people quote a post only when the post says who may quote
it. It shows a quote only after the quoted author's server approves it
([FEP-044f]). A post this site federates is public or
[unlisted](content.md#unlisted-posts), and either can be read by anyone with
its URL. Every `Note` and `Article`, unlisted ones too, carries
`interactionPolicy.canQuote` with `automaticApproval` set to the public
collection. Anyone may quote the post, and no manual approval is needed. Pages, drafts, and scheduled and trashed posts do not federate, so
they cannot be quoted.

A quoting server sends a `QuoteRequest` to the post's author. The inbox
answers it. So does any plugin inbox that hands its deliveries to the site's
own handlers.

- For a post the site federates, when the quote is the requester's own and quotes
  that post, the inbox stores an approval. It replies `Accept` with a
  `QuoteAuthorization` as its `result`. The authorization names the quote
  (`interactingObject`), the post (`interactionTarget`), and the author
  (`attributedTo`).
- For anything else it replies `Reject` and stores nothing.

The request can carry the quote. When it only names the quote, the site reads it
from the requester's server with a signed request. It refuses a quote on any other
server without reading it.

- When the requester's server answers 403 or 410, the refusal is final, and the site
  replies `Reject`.
- When the read fails in any other way, the inbox tries the request again later. This
  includes a 401 and a 404, because a server can send the request before it serves the
  quote. When the last try fails too, the request gets no answer.

The approval does not put the quote on this site's pages. The rule for
fediverse replies decides whether the quote shows or waits; see
[Fediverse replies that wait for review](comments.md#fediverse-replies-that-wait-for-review).
A quote with no approval is on no page and in no queue. The Federation screen
marks it "not shown: quote not approved", and `inbox_search` calls it
`unapproved`. Its server did not ask to quote the post, or took the request
back.

A quote that is not public is approved too. The approval names the two posts and
holds no words, and the quoting server decides who sees the quote. The quote
itself is not shown or logged here, and the Quotes notice leaves its words out.

Approvals are files, like followers.
`content/_data/federation/{username}/quotes.json` holds one object per quote of
that user's posts. Each approval is served unsigned, as ActivityStreams JSON, at
`{baseUrl}/author/{username}/quotes/{id}/`, while the post is still published.
An `Undo` of the `QuoteRequest`, or a `Delete` of the quoting post, removes the
approval. When the server asked more than once for the same quote of the same post, an
`Undo` of any of those requests removes it. Its URL then answers 404. An account's `Delete` of itself removes all of
its approvals. A new approval sends the
[Quotes notice](comments.md#being-told-about-one).

A `quotes.json` that is not valid is read as holding no approvals, with a warning
in the server's output that names the file. The quotes it approved are not shown
until it is fixed. Pages, feeds, follows and the other users' quotes are not
affected. The server never writes over the damaged file. A new quote of that
user's posts is therefore not approved. An `Undo` or a `Delete` that arrives in
the meantime takes its approval out of the file at the first start after the file
is fixed.

Mastodon keeps the copy of a post it fetched first. A post federated before the
quote policy existed cannot be quoted until its followers receive an `Update`.
Editing the post sends one. To update every announced post at once, run
`geekity resend --all` in the site directory:

```sh
$ geekity resend --all
posts/2026-03-04-hello-world.md: Update to 3 of 3 inboxes
posts/2026-03-05-another-post.md: Update to 3 of 3 inboxes
```

Each line counts inboxes, not followers, and followers behind one shared inbox
count once. `geekity resend <slug-or-path>...` does the same for named posts. The command
refuses a slug that more than one post has and lists their paths, so you can
name the post you mean. Both run the same
`resend` [admin job](configuration.md#admin-jobs) as Federation > Resend.
Each resend sends:

- an `Update` for a post that is still published
- a `Delete` for a post that was withdrawn
- a `Create` for a published post that was never announced

`--all` reaches only posts that were announced. The command runs the job in its
own process and waits for it. It delivers with no queue, so every activity is
posted before it exits. In dev mode it prints
`posts/2026-03-04-hello-world.md: Update held by dev mode, nothing sent` for
each post. It names each post with nothing to resend on standard error, and
exits `1` if there was one or if the job failed. It works while the server
runs, because both read the same files and database. The command does not send
webmentions. The Resend button on a post's row does.

[FEP-044f]: https://codeberg.org/fediverse/fep/src/branch/main/fep/044f/fep-044f.md

## Replies to fediverse replies

When someone answers a fediverse reply on one of the site's posts, they address
the person they answer, not the site. Their reply never reaches the inbox.
Most servers list a note's replies in its `replies` collection. The site reads
those collections to bring such replies in. The sweep starts when the site
starts serving and runs every hour, within these limits:

| Limit      | Value     | Meaning                                                                                                                     |
| ---------- | --------- | --------------------------------------------------------------------------------------------------------------------------- |
| Interval   | 6 hours   | How long a thread is left alone after it was read.                                                                          |
| Age        | 30 days   | How old a post gets before its thread is no longer read, by the post's date.                                                |
| Depth      | 4 levels  | How far below the post a fediverse reply may sit and still have its collection read.                                        |
| Pages      | 3         | How many pages of one collection are read. Mastodon's first page holds the author's own replies only.                       |
| Collection | 100 notes | How many of the notes one collection lists are read at a time.                                                              |
| Thread     | 150 notes | How many notes of one thread are read in a sweep: the replies whose collection is read, and the notes the collections list. |
| Sweep      | 200 notes | How many notes one sweep reads, in all threads.                                                                             |

When a sweep meets one of the last three limits, it logs a warning. The next
time the thread is read, 6 hours later, the site goes on from the note where it
stopped, and begins from the first one again after the last. A restart also makes
it begin from the first. Threads that a sweep did not get to are read by the next
sweep, an hour later, before the threads that were read more recently.

Every request is signed as the site's first account, like the actor profile
fetches. The site keeps a reply only when all of these are true:

- It answers the note whose collection listed it.
- It is addressed to the public.
- Its actor is on the note's own server.

The site never fetches a note on its own origin, because it already has what
it published.

The site logs a reply found this way as a `Create` that was never delivered. It
writes a line in `content/_data/federation/inbox/{yyyy}-{mm}.jsonl` with:

- `"fetched": true` in front of it
- an `actor` taken from the note's `attributedTo`
- the id `{note id}#fetched`

After that it is a reply like any other. It is threaded under the reply it
answers by its own URL, counted, given a `/replies/` feed, and listed on the
federation screen. Its author's `Delete` removes it.

The site never logs a note twice. The sweep skips a note that the inbox already
holds, that the site holds as a
[migrated comment](comments.md#migrated-comments), or that a moderator deleted. When a note the sweep
fetched first is later delivered, the delivery replaces the fetched line. If the
fetched copy was edited later than the delivered one, its words stay. The
site reads an imported fediverse reply's collection by its note id, its
`origin`.

The site removes a fetched reply, with the fetched replies under it, when:

- its server answers 410 for it, or
- its server answers 404 for it twice, or
- a collection read to its end no longer lists it, twice. A collection that lists
  nothing counts when its `totalItems` is 0, or when it has pages and no
  `totalItems`.

A 404 or a missing entry can be a fault of the server that is soon repaired, so the
first one changes nothing. The site removes the reply when the next answer, at least
6 hours later, is the same. A read that fails is not an answer. The site remembers
the first answer in memory only, so after a restart it needs two again.

Each collection answers only for the notes that answer its own note. A collection can
go on embedding a copy of a note whose own URL answers 404 or 410. The copy does not
count as an answer from that URL, and the site does not take the note from it again
until its next restart.

The stored comment goes with it, whether it waits for review or was approved. A
reply that waits is read again only while the collection it was found in lists it.
The replies to a reply that waits are not read until it is shown.

**Edits.** The sweep reads a fetched reply again while a collection lists it. When
its author has edited it, the site takes the new words as if an `Update` had
arrived, under the [review rule](comments.md#fediverse-replies-that-wait-for-review).
A copy whose date is older than the edit the site has changes nothing. The date is
the note's `updated`, or its `published` when it has no `updated`. A date in the
future does not count as a date. When the date is the same, or there is none,
different words count as an edit. This also undoes
a change you make by hand to the words of a fetched reply. The sweep never
changes the words of a delivered reply, because its server sends an `Update`.

The site never removes a delivered reply this way. These change nothing: a
note with no `replies` collection, a server that answers with any other error, a
collection that lists nothing but does not say it is empty, and a collection cut
off by the page limit. The thread keeps what it holds, and
the sweep moves to the next reply.

The site reads `replies`, not the conversation a note names in `context`
([FEP-7888]). Mastodon publishes `replies`, and few servers publish a `context`
collection yet.

[FEP-7888]: https://codeberg.org/fediverse/fep/src/branch/main/fep/7888/fep-7888.md

## Relays

A [Mastodon-style relay][fepae0c] boosts every public activity it receives to
the instances subscribed to it. A site with no followers yet reaches people
this way. The setting is `relays`: one relay inbox per line on
`/admin/federation/settings`, stored in `site.json` like every other setting.
One useful relay is `https://tags.pub/user/_____relay_____/inbox`. It boosts
any public post that carries a hashtag it tracks. Every `Article` this CMS
builds carries one hashtag per tag and per category.

Adding a line sends that inbox a `Follow` whose object is the ActivityStreams
Public collection. The `Follow` is signed by the site's first account and
carries the Linked Data signature that a Mastodon-style relay verifies. The
site uses the first account because a relay subscription is an agreement for
the whole instance, not for one person. The first account is the one actor the
site can pick without asking.

The relay answers `Accept` or `Reject`, possibly days later, because a
subscription may need a human to approve it. The answer arrives in the site's
inbox and updates the subscription. The site takes an answer only from the
relay: the actor its earlier answer named, or, before it has answered, an actor
on the host of the relay inbox. The answer must also name a relay `Follow` that
the site sent. Removing the line sends an `Undo` of the
same `Follow`. Subscription changes run one at a time, and each one reads the
setting and the records when its turn comes. A relay that is added and then
removed while earlier changes are still sending leaves no record.

In dev mode the site holds the `Undo`. The record stays, in the `leaving`
state, with the reason on it, because the relay still holds the subscription.
The first sync after dev mode is turned off sends the `Undo` and drops the
record. A leaving relay that is listed again is followed again.

Retry on the federation screen sends a new `Follow` only to a pending relay
that the setting still lists. An accepted relay keeps its subscription. A
rejected relay is not asked again: remove it and add it back to ask again.

The site delivers only to an accepted relay. An accepted relay is one more
inbox in the fan-out. A relay inbox that is also a follower's shared inbox gets
one POST for both. It receives, as well as the author's followers:

- every `Create`, `Update`, and `Delete` for a public post, whoever wrote it
- every `Update` and `Delete` for a post it was sent before, after the post is
  unlisted
- the actor `Update` that a profile change sends

The delivery log records each relay outcome against the relay's actor id and
inbox, as it does for a follower. Resend therefore reaches relays too. The
`Follow` and the `Undo` are recorded the same way, against the relay inbox, so
a `Follow` that could not be delivered shows its error beside the waiting
relay. A relay that refuses the `Follow` answers with a `Reject`, which sets
the relay's reason instead. Until the relay answers, the inbox stands in for
the actor id.

```ts
cms.admin.listRelays(); // inbox, actor, state, reason, follow id, times
await cms.relays.sync(); // reconcile the records with the setting
await cms.relays.retry(inboxId); // send the follow again, if still pending
```

The records live in `ap_relays`, keyed by inbox. They are operational state,
not a source. The setting is the source. If the setting names a relay that has
no record, after a rebuilt database or a restored content directory, the site
follows it again the next time the server starts. CLI commands such as
`geekity resend` do not change relay subscriptions.

[fepae0c]: https://w3id.org/fep/ae0c

## A user's profile

An actor's fields come from the user record, edited on `/admin/users/<id>` and
stored in `data/users.json`:

| Actor field         | User record field |
| ------------------- | ----------------- |
| `name`              | Display name      |
| `summary`           | Bio, as HTML      |
| `icon`              | Avatar            |
| `attachment`        | Links             |
| `preferredUsername` | Login             |

The author archive is headed with the same profile, so a page and an actor
always show the same details. `alsoKnownAs` lists every URL the user answers
to: the actor id, the archive, and `/@{username}`. The profile has more
fields that the actor does not carry: a given name, a family name, a job title
and a location. A theme can print them beside the name, and the site author's
vCard uses the two names for its `N`.

The bio is Markdown. The `summary` is that Markdown rendered as HTML, a `<p>`
per paragraph, with every link to this site made absolute. Raw HTML typed in
the bio is escaped rather than passed on, so a `<` or `&` in it reaches other
servers as text.

The avatar is a path like `/uploads/2026/09/me.png`, stored with the site's
other uploads. The actor carries it as an absolute URL, resolved against the
current base URL, because a peer cannot resolve a path. If the avatar is
already an absolute URL, the site leaves it unchanged. Use that to serve a
profile picture from a CDN.

Saving a profile delivers an `Update` of that user's actor to their followers.
The followers' servers then refresh their cached copy of the profile. A save
that leaves the stored profile as it was sends nothing. Saving the settings screen sends nothing, because the site is not an actor.
`cms.delivery.updateActor(user)` sends an actor `Update` from code. Its outcome
is recorded like every other activity's, with the actor's id as its object and
no slug. It is therefore not a row in the federation screen's per-post delivery
table, which is built from the posts in the content index.

## WebFinger

`/.well-known/webfinger` is a CMS route, not a Fedify one. Fedify computes its
`self` link and its `aliases` from the dispatcher path, and neither can be
extended. The route answers for every form of the same person's address:

- the `acct:{username}@{host}` handle
- the bare `{username}@{host}`
- the author URL
- `/@{username}`
- the stored actor id, for a user who has one

It answers with the actor id as `self`, the archive as `profile-page`, and all
of the person's URLs as `aliases`. An unknown username answers 404.

`/@{username}` itself is a 301 to the archive of the user with exactly that
name. A handle that no user has answers 404. The handle is an alias of a user,
so a handle with no user has no archive to redirect to.

## A user's stored actor id

A user record in `data/users.json` may carry an `actorId`. It is the
ActivityStreams id the person was published under on another site, such as the
`https://example.com/?author=2` that the WordPress ActivityPub plugin
publishes. The `actorId` is identity, not cache. A follower's server keys the
account by the URL it first saw. The CMS serves the person under that URL for
the life of the account, as a post keeps its `activitypub.id`:

```json
{ "id": 2, "username": "ada", "actorId": "https://example.com/?author=2" }
```

With an `actorId` set:

- The actor document's `id` is that URL, and its keys are under it
  (`…?author=2#main-key`).
- Every activity the user sends names it as `actor` and is signed with a key
  id under it.
- The URL itself, including the query string, answers with the `Person` for a
  peer and a 301 to the author archive for a browser.
- WebFinger publishes it as `self` and resolves a lookup by it.
- The actor lists it in `alsoKnownAs`, beside the archive and `/@{username}`.

Nothing else changes. `url` is still the archive, and the collections are
still the archive's children, because a peer refetches those.

The CMS never creates an `actorId`, and no screen writes one. It comes from a
plugin's import, such as the WordPress plugin's, or you type it into the file
by hand. `/admin/users/<id>` shows it read-only beside the account. The site
ignores a value that is not an absolute `http` or `https` URL, and reads the
URL in its normal form, so `HTTPS://Example.com/?author=2` is the same id as
`https://example.com/?author=2`. An import refuses an id that is not such a
URL, one that another user already carries, and another user's author URL on
this site.

## Moving a site from the WordPress ActivityPub plugin

A site that moved here from the WordPress ActivityPub plugin keeps its users'
actor ids and its posts' object ids. Those are identity, and the CMS handles
them itself (see above). The site also needs three more things:

- its content
- the plugin's old paths, which followers' servers keep delivering to until
  they refetch the actor
- an import that brings each user's key pair and followers across

All three are in the
[`@geekity/plugin-wordpress`](../packages/plugin-wordpress/README.md) package.
A site that started on the CMS never installs it. That plugin now replaces
decision-14's switch. Where the cutover used to say "turn the switch on", it
now says install and enable the WordPress plugin.

### The cutover, end to end

1. **Start the new site in dev mode.** Set `GEEKITY_DEV_MODE=true` before its
   first boot (see [Dev mode](deploying.md#dev-mode)). From here on, followers,
   relays, links, and mail are all real. Dev mode stops all of them from
   receiving the import, the edits, or a scheduled post until step 4.
2. **Export while the WordPress site is still up.** Export each user's key
   pair. If the old site goes away before the import runs, export the followers
   too. The plugin's README explains how. Note the actor id and the numeric
   actor id from `https://example.com/?author=2`. Take a WXR export under
   Tools > Export. Copy `wp-content/uploads`, because the export does not
   include it.
3. **Install the WordPress plugin and import.** Add `@geekity/plugin-wordpress`
   to the site's dependencies and to `plugins` in its config. Run
   `geekity import wordpress example.WordPress.xml --uploads wp-content/uploads`
   for the content and media. Run
   `geekity import wordpress-actor ada --actor-id … --wordpress-id … --keypair ada.keypair.json`
   for each user. Both commands work before the plugin is enabled. Check the
   reports: every post is written, every conflict or clash is resolved, and
   every follower is added. Run the import again for a follower whose server
   did not answer. A follower whose server refused the signed fetch is not
   added by running it again; pass `--followers` a file that holds that
   follower's actor document instead. Tools > Dev mode shows that the imports sent nothing. You can run
   both imports again safely. Run them over a fresh export just before step 4
   to pick up what WordPress received in the meantime.
4. **Enable the WordPress plugin, move the DNS, and go live.** Enable the
   plugin under `/admin/plugins`, then move the DNS. Remove `GEEKITY_DEV_MODE`
   and run `geekity dev-mode off`. Nothing held during the migration is sent.
   Followers' servers keep delivering to the plugin's old inbox paths until
   they next refetch the actor. The plugin receives those deliveries. Once
   WordPress no longer answers, run both imports one last time over its final
   export. They merge what arrived between the export and the DNS move. They
   leave unchanged anything this site wrote or edited since.
5. **Watch.** `/admin/federation` lists the users with their actor ids and
   followers. The plugin's own screen under Plugins lists each old path with
   the time it was last requested. Deliveries decrease as each follower's
   server refetches the actor and learns the new endpoints.
6. **Disable it.** When every path has shown _Never_ for long enough, disable
   the plugin. Wait weeks, not days, because a quiet instance refetches rarely.
   Disabling the plugin also ends the redirects from the old
   `/wp-content/uploads/` media URLs. If the site still gets links to those,
   keep the plugin enabled. The paths stop working on the next request, with
   no restart. If something still used them, enable the plugin again. That
   also takes effect on the next request.

Retiring the stored actor id, by the Move protocol, is a separate, optional
step. It is not part of the cutover. Not every follower's software supports a
`Move`, and followers on that software would stop following.

## The federation screen

`/admin/federation` shows the federation state described above. It has:

- One panel per user, with their avatar, their `@username@host` handle, the
  summary from their profile, their actor id, and their followers with avatars
  and follow dates.
- The failed deliveries of the last 7 days that no later delivery has put
  right. See [Failed deliveries](#failed-deliveries).
- The recent likes, boosts, replies and quotes from the inbox log. Each links to
  the remote object and to the post it was about. A post that answers and quotes
  nothing reads "posted". One that its sender has undone or deleted has the badge
  "taken back".
- One row per post that has been federated: who announced it, its last
  activity, when that was sent, and how many recipients it reached, is queued
  for, or failed for.

Each post row has a Resend button. **Resend every announced post** is on its
own page, Federation > Resend at `/admin/federation/resend`, because it is an
occasional repair rather than something to watch. Both queue the `resend`
[admin job](configuration.md#admin-jobs) and return at once. The job calls
`cms.delivery.resend` for each post, so it builds each post again from its file
when it runs and sends it to every current follower and every accepted relay.
The button on a row also sends that post's webmentions again. The button on the
Resend page does what `geekity resend --all` does.

The Resend page shows the latest resend job, whichever button queued it: queued, running with the posts
sent out of the total, finished, failed with the error, or interrupted. A
finished job says how many posts went to how many inboxes, and how many of
those were reached, queued or failed. Followers behind one shared inbox get one
delivery, so that inbox counts once. A disclosure under that line lists each
post with the same counts, and its webmentions when it sent them. The page names
the posts dev mode held and the paths with nothing to resend. The status updates
every few seconds without a page load until the job ends. Without JavaScript,
select **Check again** to see how far it got. While a resend is queued or
running, neither button queues a second one, and the page says so.

When the server stops or reloads during a resend, the job stops before the next
post and the next server runs it again from the first post. A post sent twice
reaches its followers as a second `Update`, which they treat as the same post.

The files decide which posts are listed. A post is listed when it carries an
`activitypub.published`, including posts in the trash. These are the posts
that some follower holds a copy of. The outcome cache supplies how each post
landed. After a site deletes `data/geekity.db`, the screen lists every
federated post with no outcome recorded, and Resend works on any of them.

### Failed deliveries

The Failed deliveries panel lists each delivery from the last 7 days that
failed and is still the newest delivery of its object to that recipient. Each
row shows the post, the activity, when it was sent, the inbox and the error. A
failure leaves the list when the same object id is delivered to the same
recipient again, or when it is 7 days old. A failed `Create` leaves only for a
later `Create` or `Delete`, because a peer drops an `Update` of a post it never
stored. A delivery about another post that shares the slug does not count. If
that later delivery fails too, it takes the earlier one's place. The
dashboard's Needs attention card counts the same failures and links to this
panel.

**Retry** on a row queues the `retry-deliveries` job for that post and inbox.
It is the job the MCP `retry_deliveries` tool queues. The job sends the post,
as its file reads then, to the recipients at that inbox whose newest delivery
of an activity failed. A recipient whose newest `Create` failed gets the
`Create`, even when a later `Update` reached it, unless a `Delete` went out
since. The others get an `Update`. A recipient whose pin or unpin failed then gets the
`Add` or the `Remove` again. The panel shows the latest retry job as the Resend
page shows the latest resend.

The panel also lists failed deliveries that are not about a post: a relay's
`Follow` or `Undo`, shown as a relay subscription, and an actor `Update` or
`Delete`, shown as the profile. These rows have no Retry button, and each one
stays for 7 days unless a later delivery to that recipient replaces it. To retry a
relay subscription, use Retry on the Relays panel. The profile goes out again
to every follower the next time it changes.

A Relays panel sits between the followers and the inbox log. It has one row per
subscription, with:

- its inbox
- its state: waiting, accepted, or rejected
- when the state last changed
- the reason, if the relay refused
- the last activity delivered there, and its outcome, with the error when the
  last attempt failed

A subscription that is still waiting has a Retry button. Retry sends the
`Follow` again under a new id.

## Testing federation against a real Mastodon account

You cannot finish testing federation on localhost. Mastodon must reach the site
to fetch the actor, verify a signature, and deliver a `Follow`, and it cannot
reach `http://localhost:3000`. [`fedify tunnel`] gives the local server a
public HTTPS address while the command runs. That is enough to test the whole
round trip by hand:

```sh
pnpm dlx @fedify/cli tunnel 3000
# The ephemeral public address is up and running:
# https://quiet-sun-42.serveo.net
```

Leave the tunnel running. Boot the site with `baseUrl` set to the address it
printed, because every ActivityStreams id is built from `baseUrl`. A site
booted on `http://localhost:3000` serves actors with ids like
`http://localhost:3000/author/{username}/`, and no remote instance can
dereference those:

```sh
GEEKITY_BASE_URL=https://quiet-sun-42.serveo.net geekity serve
```

Then, from a Mastodon account:

1. Search for `@ada@quiet-sun-42.serveo.net`. The handle is a username at the
   tunnel's host. The profile appears with that user's display name, bio, and
   avatar.
2. Follow it. The `Follow` arrives at `/author/ada/inbox/` (or at `/inbox/`),
   the CMS answers `Accept`, and the account appears on `/admin/federation`
   within a second or two.
3. Publish a post, from the editor or by writing a file into `content/posts/`.
   The site delivers a `Create`, and the post appears in the follower's home
   timeline. `/admin/federation` records the outcome, with a Resend button if
   the delivery failed.
4. Edit the post, then set `draft: true` on it. The `Update` and the `Delete`
   arrive.

Keep two limits in mind when you read the results of a tunnel run.

The tunnel address changes every time the command starts. Followers gathered
under one address are disposable. Their instances hold an actor id on a host
that no longer exists, so you cannot migrate them to the real domain. The
admin has no button to remove a follower yet. Run tunnel tests against a
scratch `dataDir`, not the one the real site will keep.

The key pairs live in `dataDir/keys`, not in the base URL, so they persist
across tunnel sessions. That is usually what you want. It also means that a
`data` directory copied from one deployment to another brings the first
deployment's identity with it.

`pnpm fed:smoke`, in this repository, automates part of the same test. It:

1. boots the CMS on a free port
2. runs `fedify lookup` against a user's actor and a post object
3. reads WebFinger
4. delivers a `Create(Article)` to two real inboxes over loopback

It needs no tunnel and no network, and it runs as a job in CI. See
`packages/cms/scripts/fed-smoke.ts`. Its header explains why a peer built in
the script sends the `Follow`, not `fedify inbox`.

[Fedify]: https://fedify.dev/
[`fedify tunnel`]: https://fedify.dev/cli
