# Like, Boost and Reply

A like, a boost or a fediverse reply has to come from the visitor's own
account, on their own server. The default theme puts Like, Boost and Reply
buttons under every post. Without JavaScript it shows the post's address to
search for instead. Each button opens a dialog that asks for the visitor's
server or handle, then sends the browser to that server's page for
acting on the post. The visitor likes, boosts or replies there, signed in to
their own account. The site stores nothing and receives nothing from the
dialog. What the visitor does arrives later through the inbox, like any other
reaction, and appears in [the conversation](conversation.md).

## The partial

`layouts/post.njk` includes `partials/interact.njk` on every post, after the
conversation and before the comment form. It renders whether or not the post
has reactions yet. Pages and listings do not include it.

The partial reads no key of its own. It builds the post's absolute URL from
the page:

```njk
{% set interactUrl = (page.url or "/") | absoluteUrl %}
```

That URL is the post's ActivityPub id, which is what a remote server looks the
post up by. A post with `original` in its front matter still uses this URL,
not the original's.

The packaged partial draws:

- a `section.interact` with an `h2.interact-title`, whose `data-uri` is the
  post's URL
- a `p.interact-address` that says to search for the post's address from a
  fediverse account, with the address as a link
- a `<script>` tag for `static/interact.js`, deferred

Without JavaScript, that is the whole section. `interact.js` replaces
`p.interact-address` with:

- three buttons in a `div.interact-buttons`, each with
  `commandfor="interact-dialog" command="show-modal"` and a `data-interact` of
  `like`, `boost` or `reply`
- one `dialog#interact-dialog.interact-dialog`, whose `data-uri` is the post's
  URL. It holds a heading, a line of help, a `form.interact-form` with one
  field labelled "Your server or handle", and a `p.interact-fallback` with the
  post's URL in a read-only field

The script draws these because a text browser such as Lynx prints the contents
of a closed `<dialog>`, a `<template>` or a `hidden` element. The script loads
only on a page that renders the partial, so other pages ship no JavaScript for
it.

## Where the visitor is sent

`interact.js` reads the field as follows:

1. It trims the input, removes one leading `@`, and removes a scheme and
   anything from the first `/`, `?` or `#`. A pasted profile URL therefore
   reads as its host.
2. Input with an `@` is a handle, `user@host`. Other input is a host.
3. The host must be letters, digits, dots and hyphens, with at least one dot
   and an optional `:port`. Input that does not match shows an error in the
   dialog and goes nowhere.
4. For a handle, the script asks
   `https://host/.well-known/webfinger?resource=acct:user@host` for the link
   whose `rel` is `http://ostatus.org/schema/1.0/subscribe`. It replaces
   `{uri}` in that link's `template` with the encoded post URL and goes there.
   The result must be an `https:` URL.
5. For a host, or a handle whose lookup fails, takes more than 4 seconds or
   has no usable template, it goes to
   `https://host/authorize_interaction?uri=` and the encoded post URL. This is
   Mastodon's remote-interaction page.

The script stores the last input in `localStorage` under
`geekity:interact-server` and fills it in the next time the dialog opens. When
storage is blocked, the field starts empty.

## Override or remove it

A site theme replaces the section with its own `partials/interact.njk`. See
[Overriding a template](overriding-a-template.md). An override that keeps
`interact.js` has two choices. It can keep `section.interact` with its
`data-uri` and a `p.interact-address`, and the script draws the controls. Or it
can draw its own dialog, and the script uses that one. Its own dialog must have
what the script reads: the ids `interact-dialog` with its `data-uri`,
`interact-dialog-title`, `interact-server` and `interact-error`, the classes
`.interact-form` and `.interact-close`, and `data-interact` on each button.

To remove the buttons, add an empty `partials/interact.njk` to the site theme.
The post then renders no section, no dialog and no script.
