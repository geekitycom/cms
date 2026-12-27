# The admin

Booting also mounts the admin at `/admin`. The server renders it from templates
that ship inside the package, outside the theme search path. A site's theme may
override any public template. It must not be able to shadow the login form.

| Route                                            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/admin`                                         | The dashboard. Stat tiles count posts, drafts, pages, wiki pages, followers, comments waiting and unread messages. A Needs attention card appears only when something fails. It counts failed and interrupted jobs, failed federation deliveries not since followed by another delivery of the post to that recipient, failed webmentions from the last 7 days, federation deliveries Fedify is retrying, and jobs running for over an hour, and links each count to where it is handled. The core's widgets follow. Writing goal shows the signed-in user's progress toward their writing goal and their streak, only for a user who tracks writing goals; see [Writing goals](writing-goals.md#the-writing-goal-card). Fediverse shows likes, boosts and replies per day. Followers shows the follower count at the end of each day, with follows and unfollows. Top posts lists the five posts with the most likes, boosts, replies, webmentions and approved comments over the period, each linked to its editor. The next three widgets ignore the period. Recent interactions lists the ten newest comments, webmentions, fediverse likes, boosts and replies, and new followers. Posting activity shows published posts per day over the last 52 weeks, in the site's time zone. Scheduled posts lists the next five posts waiting for their date, with the time each publishes in the site's time zone and a link to its editor, and appears only when a post is waiting. Gemini traffic counts the gemtext pages the site served over `gemini://` and over HTTP; see [Gemini traffic](#gemini-traffic). Each enabled plugin's widgets come last. `?period=30` covers 30 days instead of 7. Each user can arrange the cards below the stat tiles in two columns, and collapse and remove them. See [The dashboard](#the-dashboard). |
| `POST /admin/dashboard/layout`                   | Saves a change to the signed-in user's dashboard arrangement and redirects back to `/admin`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/admin/posts`, `/admin/pages`, `/admin/wiki`    | The listings and the editors. See [Wiki pages](#wiki-pages) for the wiki screens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/admin/posts/new`                               | Choose a kind of post. `?kind=photo` (or another kind) opens that kind's editor.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/admin/wiki/new`                                | A new wiki page. `?slug=` and `?title=` fill in the form.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/admin/tags`, `/admin/categories`               | Every term in use, with rename, merge and delete.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/admin/tags/rename`, `/admin/categories/rename` | `POST` only. Renames a term, or merges it into one that exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/admin/tags/delete`, `/admin/categories/delete` | `POST` only. Takes a term out of every file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/admin/navigation`                              | Navigation > Menus: every menu the site holds. `POST` saves one menu's items.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/admin/navigation/add`                          | `POST` only. Adds an empty menu under the name the form gives.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/admin/navigation/delete`                       | `POST` only. Deletes one menu the active theme renders nowhere.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/admin/media`                                   | Everything under `content/uploads`, with the URL, the Markdown and what uses it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/admin/media/upload`                            | `POST` only. Stores one file by the rules the editor's upload enforces.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/admin/media/replace`                           | `POST` only. Writes a new file of the same format over one upload, and sends an `Update` for each published post that attaches it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/admin/media/delete`                            | `POST` only. Deletes one upload, asking first when a document points at it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/admin/media/alt`                               | `POST` only. Sets a picture's alt text, or marks it decorative, in `media.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/admin/comments`                                | Pending, approved and spam, with approve, spam, delete and reply.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/admin/comments/moderate`                       | `POST` only. Approves one comment, files it as spam, or deletes it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/admin/comments/reply`                          | `POST` only. Posts an approved reply under the comment it answers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/admin/messages`                                | The contact form's inbox, with a Spam list beside it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/admin/messages/read`                           | `POST` only. Marks one message read, or unread again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/admin/messages/delete`                         | `POST` only. Deletes one message, and its file with it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/admin/appearance/themes`                       | Appearance > Themes: the themes on disk. `POST` activates the one named.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/admin/appearance/look`                         | Appearance > Look: the colour scheme and the mode of the theme in use, each scheme drawn as light and dark swatches, and a typeface for each font role the theme declares, with a sample line in the saved font.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/admin/appearance/look/colours`                 | `POST` only. Saves the colour scheme and the mode. A refused value returns to the page with status 400 and writes nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `/admin/appearance/look/fonts`                   | `POST` only. Downloads each chosen Google family, then saves the typeface of the headings, the body text, and the menus and labels. A family Google lacks, one missing a style its role needs, or no network returns to the page with status 400, the reason beside the field, and writes nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/admin/plugins`                                 | Plugins: every installed plugin, Enable and Disable, and an Add plugin button.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/admin/plugins/add`                             | Add plugin: a package name, an optional version and your password. It installs into the plugins folder and returns to Plugins. A refused or failed install comes back to this page with what was typed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/admin/plugins/<package name>`                  | A running plugin's own screen, such as `/admin/plugins/@geekity/plugin-wordpress`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/admin/tools`                                   | Tools > Content index: what the index holds, and the button that rebuilds it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/admin/tools/rebuild-index`                     | `POST` only. Offers the rebuild, then reads every file again on the live site.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/admin/settings`                                | Settings > General: title, tagline, author, base URL, time zone, language, locale, site icon.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/admin/settings/reading`                        | What the homepage displays, posts per page, the notify server.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/admin/settings/permalinks`                     | The tag, category and wiki bases, and the archive redirects already recorded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/admin/settings/discussion`                     | Comments, the types that take them and the closing window, webmentions, which fediverse replies wait for review, the Akismet key, and the hCaptcha site key and secret.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/admin/settings/akismet`                        | `POST` only. Saves the Akismet key, or forgets it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/admin/settings/hcaptcha`                       | `POST` only. Saves the hCaptcha site key and secret, checks them, or forgets them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/admin/settings/email`                          | The mail provider, the From line, the reply-to and the contact address.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/admin/settings/notifications`                  | What the signed-in user is emailed about: a switch per notice and, for a notice that can be batched, as they arrive, hourly or daily. Saves only that user's choices.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/admin/settings/mail`                           | `POST` only. Saves a mail credential, or forgets every one of them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `/admin/settings/mail/test`                      | `POST` only. Sends the theme's test message through the whole chain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/admin/users`                                   | Who may sign in: a row each, with Edit and Delete. Nothing on it edits anybody.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/admin/users/new`                               | Users > Add new: the add form, which asks for your password. `POST` adds one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/admin/users/<id>`                              | One user: the account, the profile, the notices, your password, and the delete.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/admin/users/password`                          | `POST` only. Changes the signed-in admin's own password.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/admin/users/email`                             | `POST` only. Sets or clears the email address on the user the form names. It asks for your password.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/admin/users/profile`                           | `POST` only. Saves the whole public profile of the user the form names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/admin/users/delete`                            | `POST` only. Deletes the user the form names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/admin/federation`                              | The actors, their followers, failed deliveries, the inbox log, and per-post delivery.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/admin/federation/settings`                     | Federation > Settings: the relays the site subscribes to.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `/admin/federation/resend`                       | Federation > Resend: the latest resend job and **Resend every announced post**. A `POST` queues a resend of one post and its webmentions, as its file reads then.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/admin/federation/resend-all`                   | `POST` only. Queues a resend of every announced post, as `geekity resend --all` does.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/admin/federation/retry`                        | `POST` only. Queues a retry of one post to one inbox, for the recipients there whose newest delivery of it failed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/admin/setup`                                   | First run: creates the first admin. Closed once a user exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/admin/login`                                   | Username and password.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `/admin/logout`                                  | `POST` only. Deletes the session row and sends `Clear-Site-Data`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `/admin/_static/*`                               | The admin's own stylesheet and scripts, cached for an hour. Admin pages link each file with the CMS version in the query, such as `admin.css?v=0.37.0`, so a browser fetches new files after an upgrade. The server ignores the query, so a URL without it serves the same file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

The screens behind the login share one layout:

- a bar across the top with the site name and a link to the public site
- the menu down the left
- a place for flash messages

`flash(c, 'notice', '…')` queues a message on the session row. The next page
the browser requests shows it and clears it. A flash message survives exactly
one redirect.

## The admin's look

The admin uses DaisyUI 5 on Tailwind v4 (decision-30). Its stylesheet,
`admin/static/admin.css`, is compiled at build time from `admin/src/admin.css`
and ships in the package, like the default theme's stylesheet. It includes
every built-in DaisyUI theme. The default is `light`, and `dark` applies when
the system prefers dark. A site cannot override the stylesheet or add a theme
of its own.

The admin bar is the same component on the admin and across the top of every
public page a signed-in user views. It is a `<geekity-admin-bar>` element that
holds a declarative shadow root, so neither the site theme nor the admin's
theme reaches inside it. It uses its own light or dark palette, following the
user's admin theme. On a public page it pushes the page down by
`--geekity-admin-bar-height`. It also adds the `geekity-admin-bar` class to
`<html>`, for a theme that needs to make room of its own.

Each user picks their own admin theme on their own screen under Users: any
built-in DaisyUI theme, or Follow the system. The choice is stored as
`adminTheme` on the user in `data/users.json`. Every admin page rendered for
that user carries it as `data-theme` on `<html>`. Follow the system stores
nothing and puts no `data-theme` on the page. The login, setup,
forgot-password and reset screens never carry one.

The stylesheet is a build product, like the default theme's. Its source is all
of Tailwind, Preflight included, plus the DaisyUI 5 plugin. `pnpm build` and
the package's `pretest` compile it to `packages/cms/admin/static/admin.css`,
which is gitignored. `pnpm --filter @geekity/cms build:admin` compiles only the
stylesheet. Tailwind reads class names from the templates under `admin/` and
from `editor/look.ts`.

## The dashboard

A **Finish setting up this site** notice is at the top of `/admin` while a
setting is missing and something that depends on it fails without an error.
Each line links to the page that fixes it:

| Warning                        | When it shows                                                          |
| ------------------------------ | ---------------------------------------------------------------------- |
| No mail provider               | Settings > Email has no provider, so the site sends no email.          |
| No mail credential             | A provider is chosen and its key or server is missing.                 |
| Your account has no address    | The site can send mail and the signed-in user has no email.            |
| hCaptcha incomplete or refused | Only one of its two keys is stored, or hCaptcha refused the pair.      |
| hCaptcha refusing forms        | hCaptcha refused to check a visitor's form, and none has passed since. |
| Akismet key not recognised     | Akismet refused the stored key when it was last checked.               |

An optional feature that is off, such as hCaptcha with no keys, shows nothing.

The cards under Activity on `/admin` belong to whoever is signed in. On a
wide screen they sit in two columns. Each column is a stack: a card sits
directly under the card above it in the same column, whatever the height of
the cards in the other column. On a narrow screen the columns become one, with
the left column's cards first and then the right column's.

Each card has these buttons beside its title:

| Button | What it does                                            |
| ------ | ------------------------------------------------------- |
| ↑      | Moves the card one place up its column.                 |
| ↓      | Moves the card one place down its column.               |
| ← / →  | Moves the card to the other column, at the same height. |
| − / +  | Collapses the card to its title, or expands it again.   |
| ✕      | Removes the card from the dashboard.                    |

A card in the left column has →, and a card in the right column has ←. When
the other column has fewer cards above that place, the card goes to the end
of it.

With JavaScript, each card also has a drag handle (⠿) beside its title. Drag
a card by the handle to a new place in either column, or into the empty space
under a column, including an empty column. The buttons stay for keyboards and
touch screens. The gear (⚙) beside the period tabs lists the removed cards,
each with an Add back button. When no card is removed, it says so.

A collapsed or removed card's widget is not loaded, so it costs nothing on
each visit. The stat tiles and the Needs attention card are not arrangeable.

The page answers without waiting for any widget. A card with a result kept
from an earlier load shows it at once. A card with no kept result shows a
placeholder. The browser loads each card that has no result, or whose result
is past its refresh time, from `/admin/dashboard/widget?key=<card key>&period=<days>`
and puts the content in place. That endpoint gives a widget up to 20 seconds. That endpoint answers 204 for a widget with
nothing to show, and the browser removes its card. Without JavaScript, the
page links to `/admin?wait=1`, which waits up to 3 seconds for each widget
before it answers.

The arrangement is stored on the user in `data/users.json` as
`dashboardLayout`, next to the admin theme, so it follows the user to other
browsers. It holds `columns`, a list of card keys for the left column and one
for the right, and `collapsed` and `removed` lists. A key is
`core:<widget id>` for a core card and `<plugin name>:<widget id>` for a
plugin's card. A user with no saved arrangement sees the cards in the default
order, alternating left and right. A card the saved columns do not list, such
as a new core card or the card of a newly enabled plugin, goes at the end of
the column with fewer cards. A saved key for a card that no longer exists,
such as one from a disabled plugin, is ignored. A removed card keeps its
place, so Add back returns it to the column it was in.

An arrangement saved before the columns holds one `order` list. It is read as
columns that alternate left and right in that order, and the next change
saves it as `columns`.

Each button is a form post with the CSRF token, so every action works without
JavaScript.

### Gemini traffic

A Gemini client runs no JavaScript, so a page-view tracker in the theme never
sees it. The server counts gemtext pages itself. A request counts when it is a
`GET` that the site answers with status 200 and a `text/gemini` body.
A request over `gemini://` counts as `gemini`. A `.gmi` URL or an
`Accept: text/gemini` request over HTTP counts as `http`.

A request that ends in a redirect, a 404, an error, or the search prompt does
not count. The Gemini listener tries `index.gmi` before the path it was given,
and only the attempt that serves the page counts.

The server keeps one count per day, transport, and path, in the site's time
zone. It drops the query string and stores `/notes/index.gmi` as `/notes/`, so
one page has one count whichever URL asked for it. It stores no client
address and no query string. A search query is something a visitor typed.

The **Gemini traffic** card shows these counts for the period. Each transport
has a total, compared with the period before, and a count per day. The card
also lists the five most requested paths, with both transports added
together. While **Serve over Gemini** is off, the card says so. It still
shows `.gmi` pages served over HTTP.

## The menu

The menu follows WordPress's classic admin menu. It has fourteen sections:
Dashboard, Posts, Pages, Wiki, Navigation, Media, Comments, Messages,
Appearance, Plugins, Users, Tools, Settings and Federation. Each section is a heading over one or
more children.

- Clicking a heading opens the section and goes to its first child.
- The open section shows its children.
- The current child carries `aria-current="page"`. On Users, the menu shows
  that you are on Users > All users.

Tags and categories are children of Posts, because a tag exists only on posts.
Every section has at least one child, even when it has one screen. The rule
then has no exception, and a second child can appear later without changing
the menu's shape.

The menu has no JavaScript. The server knows which section is open, so opening
a section loads a page.

The whole menu is `ADMIN_SECTIONS` in `src/admin/menu.ts`. To add a site's own
screen to it, make two changes:

```ts
// 1. One entry in the section's children, naming the screen and its URL.
{ child: 'imports', label: 'Imports', url: '/admin/imports' }

// 2. The same pair on whatever that screen renders.
render(c, 'layouts/imports.njk', { section: 'posts', child: 'imports' });
```

Nothing else changes. The heading, the landing URL and the `aria-current`
marking follow from the entry. If a screen names a section or a child that the
registry does not hold, rendering throws `UnknownAdminScreenError`. The mistake
fails a test instead of rendering a menu that marks nothing.

## The admin editor

The editor at `/admin/posts/{slug}` is a plain form. The body is a
`<textarea>`. The Preview button submits the form to `/admin/preview` in a new
tab. Both work with JavaScript switched off, and every change below keeps
that working.

### Kinds of post

"+ New" opens `/admin/posts/new`, which lists the kinds of post: Note, Photo,
Link, RSVP, Event, Check-in, Episode and Review, and a card for a Page. Each
card is a link to `/admin/posts/new?kind=<kind>`. That kind's form shows only
its own fields:

- Note: an optional title (a title makes the note an article) and the body.
- Photo: the photos, each with its alt text, a grid of the newest images in
  the media library to tick, and a box for a photo at a web address. A ticked
  image is added when you save. Add the ticked photos adds them at once, so
  you can write their alt text first.
- Link: Replies to, Likes, Reposts or Bookmarks, and the address of the page.
- RSVP: the event's address and the answer.
- Event: when it starts and ends, and where.
- Check-in: the place and its coordinates.
- Episode: the audio or video file, its transcript and its other versions.
- Review: what is reviewed (a book, movie, TV show, album, place or other),
  that item's own fields, a rating from 1 to 5 stars, and the review. The
  fields and labels change with the item kind without JavaScript. The item's
  picture (a book cover, a poster, album art) belongs to the item. A place
  review can also carry your own photos. Find searches for the item by its
  title, and Look up fills in the item from its ID. See [Find](#find) and
  [Look up](#look-up).

The sidebar holds what every kind shares: Publish (the buttons, Draft, the
date, Visibility and Author), Tags and categories, Location, Address, Summary
and language, Syndicate to, and Display and discussion.

Change type, beside the heading, sends the form back to be laid out as
another kind. Nothing is saved, and every value you typed is kept. It works
with JavaScript switched off.

An existing post opens on the kind its properties give it, by Post Type
Discovery. A Micropub app can send a post that has properties of several
kinds, such as a reply with photos. The editor shows the other kinds' fields
under Also on this post, and a save keeps them all.

Pages > Add new opens the page editor directly.

### Look up

On the review form, Look up sits beside the item's ID. It reads what the ID
box holds, asks a source about the item, and fills in the boxes that are
still empty: the title, the by field (author, director, network or artist),
the year, the address, and for a TV episode link the season and episode. For
a place it fills the name, street address, locality, region, country and
website. A box you have typed in is never changed.

| ID                                           | Source                                                                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| An ISBN, as `isbn:…` or bare                 | The Open Library Books API, and its cover by ISBN when the book names none                                                   |
| An Open Library edition link                 | The Open Library Books API by the edition's ID, and its cover by that ID when the book names none                            |
| A DOI, as `doi:…`, bare, or a `doi.org` link | The Crossref REST API. The request carries your user's email, when you have one, so it goes to Crossref's polite pool        |
| A MusicBrainz release group or release link  | The MusicBrainz web service, and the front image from the Cover Art Archive                                                  |
| A TMDb movie or TV link                      | The TMDb API. Needs a TMDb key                                                                                               |
| An IMDb title link                           | The TMDb API, which finds the title by its IMDb ID, when the site has a TMDb key. Without one, the IMDb page itself          |
| An OpenStreetMap node, way or relation link  | Nominatim's lookup, with the place's address and its website when OpenStreetMap has one                                      |
| Any other link                               | The page's JSON-LD (a Book, Movie, TV series, album, game, product or other creative work), then its OpenGraph and `<title>` |

When the picture box is empty, the item's cover, poster or album art is
downloaded into the media library, not linked from the other site. Its alt
text is filled in as the picture's name for the title, such as
`Poster for Dune: Part Two`, and written to the library too. A picture
already in the box is kept.

Every request goes through the same guards as a cited page's preview: public
hosts only, a 10-second deadline, a size limit, and the site's
`Geekity/1.0` User-Agent with its contact address. MusicBrainz and Nominatim
are each asked no more than once a second from one site.

When nothing is found, the sentence beside the button says why: no such book,
a source that could not be reached, a TMDb link with no key, or a page that
names nothing. The form is otherwise unchanged.

Look up is a submit button. Without JavaScript it posts the form, and the
editor comes back with the boxes filled and nothing saved, as Change type
does. With JavaScript, `admin/static/item-lookup.js` posts the form to
`POST /admin/item-lookup` and fills the boxes in place. Saving never looks
anything up: the ID is saved as typed.

IMDb answers a server's request for one of its pages with a challenge for a
browser, so an IMDb link finds nothing without a TMDb key.

### Find

Above the ID box, for every item kind but Other, a "Find the book" box (movie,
TV show, album or place) searches the item's source by title. It searches
when you press Enter or Search, not as you type: Nominatim's usage policy
forbids autocomplete, and one search per press keeps every source to its
limits. Each match shows a small picture, the title, the by field and year
(or the address, for a place) and the source. The list ends with where to
paste a link when the item is not there.

| Kind      | Source                                                                       | A pick looks up                                            |
| --------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Book      | Open Library's `search.json`, with each work's best edition                  | The edition's ISBN, or the edition's link when it has none |
| Movie, TV | TMDb's movie or TV search, and each match's director or network. Needs a key | The TMDb link                                              |
| Album     | MusicBrainz release group search, with art from the Cover Art Archive        | The release group link                                     |
| Place     | Nominatim's search, credited to OpenStreetMap's contributors                 | The OpenStreetMap link                                     |

Picking a match runs Look up on its ID, so it fills the same empty boxes and
copies the picture the same way. The ID box is filled with the match's ID
when it is empty.

The pictures in the list are fetched by the site and sent as `data:` URIs, so
the admin's `img-src` stays `'self' data:` and the sources never see the
admin's address. A search answered in the last hour is answered again from
memory rather than sent twice, as Nominatim asks.

The box needs JavaScript. It is drawn hidden, and
`admin/static/item-lookup.js` shows it and calls
`GET /admin/item-search?kind=…&q=…`. Without JavaScript the box is not shown,
and the ID box and Look up work as before.

#### The TMDb key

Settings > General has a Movies and TV shows panel for the TMDb key. Get one
from your account's API settings on themoviedb.org; the API key and the API
read access token both work. The key is the secret `tmdb.key` setting, kept in
`data/tmdb.json` at mode `0600`, and the page shows only its last four
characters. A deployment can set it with `GEEKITY_TMDB__KEY` instead. TMDb's
terms allow non-commercial use with attribution, which the panel gives.

### What JavaScript adds

`packages/cms/admin/static/editor.js` upgrades the form when it loads:

- CodeMirror 6 in Markdown mode replaces the textarea's _view_. The textarea
  stays in the form and holds the submitted value.
- Tab and Shift-Tab indent and dedent the line, or every selected line. On a
  list item, Tab nests the item under the item above it, at that item's text
  column: two spaces under `- `, three under `1. `. Shift-Tab moves it back out
  to its parent's indent. To move focus out of the editor with the keyboard,
  press Escape and then Tab.
- The Preview button becomes a Write/Preview tab. The tab posts the current
  body and shows the response in a sandboxed frame.
- An "Add file…" button, or a file dropped on the editor, posts to
  `/admin/uploads` and pastes the returned Markdown at the cursor.
- The form is autosaved to `/admin/autosave` while you type. See
  [Autosave in the editor](#autosave-in-the-editor).
- A "Write in focus" button beside the Write/Preview tabs, or Ctrl+Shift+F
  (Cmd+Shift+F on a Mac), shows only the title and the body. See
  [Writing in focus](#writing-in-focus).
- The [word counter](#the-word-counter) under the body updates as you type.
- Wiki links are highlighted, and a link to a missing wiki page is marked. See
  [Wiki links in the editor](#wiki-links-in-the-editor).

`editor.js` is a build product. Its source is `packages/cms/editor/main.ts`,
which has its own `tsconfig.json` with the DOM lib and no node types. esbuild
bundles it in `scripts/build-editor.js`. `pnpm build` runs the bundler after
`tsc`, so an install (through the root `prepare` script), a CI job and a
publish all produce it. `admin/` is already in the package's `files`, so the
bundle ships. The bundle is gitignored, and CodeMirror is a devDependency. The
admin fetches nothing from a CDN and works offline.

`POST /admin/preview` renders through the same `renderMarkdown` and the same
theme layout as the public site. The preview matches what publishing would put
on the site, theme overrides included. Preview writes nothing.

While you are signed in, you can also read an unpublished post at its own
permalink. This covers a draft, a scheduled post, or a post whose visibility
the site does not recognize. A Micropub app such as iA Writer opens this URL
after it posts a draft.

- The theme renders the page as it will be published, under a banner. The
  banner says why the post is not published and that only signed-in users can
  see it.
- The response carries `Cache-Control: private, no-store`,
  `X-Robots-Tag: noindex` and a robots `noindex` meta, with no `ETag` or
  `Last-Modified`. No shared cache keeps it, and no later request revalidates
  against it.
- Only the HTML page is served. Its `.md`, `.gmi` and `.json` representations and its
  ActivityStreams object still return 404.
- The post stays off every list, feed, the sitemap and search, for signed-in
  users too.

For a visitor who is not signed in, the permalink returns the same 404, body
and headers as a URL with nothing at it. A post in the trash is never shown,
to signed-in users either. See [The trash](#the-trash).

`POST /admin/uploads` stores one file at
`content/uploads/{yyyy}/{mm}/{slug}{ext}` and returns `{ url, markdown }`. It
never overwrites a name. A second `photo.png` becomes `photo-2.png`.

Three checks must pass before anything is written:

- The extension is on the site's allowlist.
- The media type the browser declared is one that extension may have.
- The file's first bytes match that format.

A file that is too big gets a 413, and a file of the wrong type gets a 415,
both as JSON. See
[`uploadMaxBytes`, `uploadMediaMaxBytes` and `uploadTypes`](configuration.md#uploads-and-images).
Before the guard parses the form, the server counts the body's bytes as they
arrive and stops at the larger of the two limits plus 8 KiB for the multipart
envelope. It does not rely on `Content-Length`, so a body sent without one is
held to the same limit. The server then holds the file to its own kind's
limit. [Request size](security.md#request-size) lists the limits on the other
admin forms.

The same rules run behind [the media library](media.md#the-media-library). The
library uses a form, not `fetch`, so a body over the limit posted from a
browser gets the 413 as plain text instead of JSON.

Both endpoints are behind the admin's guard and need the session's CSRF token,
like every other POST in the admin.

### The word counter

A line under the body shows the body's word count, such as "1,240 words". If
you track writing goals, it also shows the words you wrote today: "1,240 words
· 312 today". Both use the rules in
[What counts as a word](writing-goals.md#what-counts-as-a-word).

The server renders the counter, so without JavaScript it shows the counts as of
page load. With JavaScript it updates as you type. The words written today are
the total from your last autosave plus the words you added since then. Each
autosave answer replaces that total with the server's figure. Deleting text
that the server already has does not lower the figure. Deleting words that you
typed after the last autosave removes them again, because the server never
counts them. See [What counts as writing](writing-goals.md#what-counts-as-writing).

Screen readers hear the counter through a polite live region, and only after
typing pauses for a moment, not on each keystroke.

### Writing in focus

The "Write in focus" button, or Ctrl+Shift+F (Cmd+Shift+F on a Mac), turns on
a distraction-free mode. The title and the body fill the window in a centred
column about 70 characters wide, in the colours of your admin theme. The admin
bar, the menu, the sidebar, the other sections of the post and the Preview,
"Add file…" and "Add video…" controls are hidden. They are also `inert`, so Tab
and a screen reader cannot reach them. Entering from the Preview tab switches
to Write first.

A status line under the body shows the [word counter](#the-word-counter) and
the autosave status. There is no save button in this mode: autosave keeps the
copy, and you leave the mode to save draft, publish or update. The autosave
status is the same live region as outside the mode.

The mode asks the browser for fullscreen. If the browser refuses, or has no
Fullscreen API, the mode fills the window instead. These leave the mode:

- Escape. When CodeMirror's search panel or a completion is open, the first
  Escape closes that instead.
- Ctrl+Shift+F or Cmd+Shift+F again.
- The Exit focus button.
- Leaving browser fullscreen.

Focus then returns to the control that entered the mode: the button, or the
field that had focus when you pressed the shortcut. The text, the cursor and
the selection are unchanged. The choice is not remembered, so the editor always
opens with the mode off.

While an alert offers unsaved changes back (see
[Resuming unsaved changes](#resuming-unsaved-changes)), the mode does not turn
on. The editor's status line asks you to choose Restore or Discard first, so
the alert is never hidden without a choice.

With JavaScript off there is no button and no shortcut, and the editor is the
plain form.

### Wiki links in the editor

With JavaScript, the editor marks every [wiki link](content.md#wiki-links) in
the body as you type, in the post, page and wiki editors alike:

- A link is drawn in the primary colour with a solid underline. Its `[[` and
  `]]` are drawn as Markdown marks.
- When the cursor is at either end of a link, both its `[[` and its `]]` are
  highlighted as a matching pair.
- A link whose target has no wiki page gets a dashed underline in the error
  colour. Its title, and its `aria-description` for a screen reader, say that
  no wiki page with that slug exists yet. The mark goes as soon as the target
  names a page that exists.

Links in code spans and code blocks, and an escaped `\[[`, are not marked,
because the site does not render them as links.

A draft wiki page counts as present, and a page in the trash counts as
missing. A target whose slug is an alias of a wiki page counts as present on the
same terms. The editor reads the list of wiki pages when it opens, from
`data-wiki-slugs` on `#editor-enhance`. A page created in another tab counts
only after you reload the editor. The editor slugifies a target with the
function the server renders with, so the mark agrees with the link the page
gets. The editor does not complete titles.

With JavaScript off the body is the plain textarea, with no marks.

### Autosaved copies

`POST /admin/autosave` keeps a copy of an editor form that has not been saved
yet (decision-62). A copy is never the document. The endpoint does not write
the post or page, `locations.json` or any other store, and a published post
does not change until you press Update.

The request is the editor form, as `multipart/form-data` or urlencoded, with
the session's CSRF token. The `autosave` field names the copy:

- For a document that exists, it is the document's content path, such as
  `posts/2026-01-02-hello.md`.
- For a new document, it is an id of the form `new-` and 32 lowercase hex
  digits, given to the editor when it opens.

The server stores every text field of the form except `csrf_token`, the
`hash` the form carries, the document's type, post kind and path, and the
time. It answers `{ "key": "...", "savedAt": "<ISO time>", "wordsToday": 312 }`,
where `wordsToday` is your total of [words written](writing-goals.md#what-counts-as-writing) today,
this autosave included. A key that is
neither a content path inside `content/` nor such an id gets a 400, and a
content path that names no document gets a 404, both as `{ "error": "..." }`.
A second autosave for the same key replaces the first.

Copies are stored in `data/autosave/<user id>/`, one file for each key, mode
`0600`. A copy belongs to the user who wrote it. Nobody else can read, restore
or discard it, so two users editing one post each have their own copy.

A copy is deleted when:

- you save, publish or update the document in the editor. A save that is
  refused or that conflicts with a newer file keeps the copy.
- you move the document to the trash from the editor.
- the document is [deleted permanently](#the-trash). This deletes every user's
  copy, saved before or after the document was moved to the trash. If the file
  got a number in the trash, such as `hello-2.md`, because `hello.md` was
  already there, the site does not know its earlier name. Then another user's
  copy from before the move stays until it is 30 days old.
- you post its key to `POST /admin/autosave/discard`. The answer is
  `{ "discarded": true }`, or `false` when there was no copy. With a `return`
  field that names a path under `/admin`, the answer is a redirect there
  instead, for a form without JavaScript.
- your user is deleted.
- it is more than 30 days old when the site starts.

#### Autosave in the editor

With JavaScript on, `editor.js` posts the whole editor form to
`/admin/autosave`:

- about two seconds after the last change to the title, the body or any other
  field
- when a field loses focus, if something changed
- when the page is hidden or closed (`pagehide`), with `navigator.sendBeacon`

A form that is the same as the one the server last had is not posted again.
Pressing Save draft, Publish or Update stops autosave for that page, so no
copy is written after the save.

The editor of a new document carries its id in the hidden `autosave` field.
The script also puts the id in the address, as in
`/admin/posts/new?kind=note&autosave=new-…`, so a reload opens the editor
with the same id. The server keeps an id it finds in the address or in a
posted form, and mints a new one otherwise.

A status line under the body says where the latest copy is. It is a polite
live region, and it changes only when an autosave finishes, not on each
keystroke:

| Status                                                 | Meaning                                                                                                                                |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Saved a copy at 12:03.                                 | The server has the copy.                                                                                                               |
| Server unreachable — saved in this browser at 12:03.   | The post failed on the network or with a 5xx. The fields are in localStorage, and the script retries after 2, 4, 8 … up to 60 seconds. |
| You are signed out — saved in this browser at 12:03. … | The answer was a 401 or 403, or a redirect to the login form. The fields are in localStorage. Sign in again in another tab.            |
| The server's reason                                    | Any other refusal, such as a 400 for a key the server does not accept. The fields are in localStorage.                                 |

A browser copy is stored under the localStorage key
`geekity-autosave:<origin>:<user id>:<autosave key>`. The value is JSON with
`version`, `key`, `hash`, `savedAt` and `fields`, a list of `[name, value]`
pairs without the CSRF token. The script removes a copy it wrote when a later
server autosave succeeds. After a successful save, the next editor page names
the keys whose server copies the save deleted, and the script removes its
browser copies of them too. A signed-out autosave is not retried on a timer,
because the page's CSRF token no longer matches. The next change tries again.

If you leave the page while the form holds changes the server does not have,
the browser asks whether to leave. Submitting the form does not ask.

With JavaScript off there is no autosave, and the form works as before.

#### Resuming unsaved changes

When you open the editor of a document and the server has your copy of it, an
alert above the form says "Unsaved changes from <time>" and offers Restore and
Discard. The time is in the site's time zone, for a browser copy too. The alert is shown only when the copy was saved after the document's
`updated` time, which is when the document was last saved through the admin.
A document with no `updated` time always shows the alert for a copy. An older
copy is not offered in the editor, but it is still in the Unsaved list. A new
document's editor shows the alert when it opens with the id of a copy in its
address.

- **Restore** opens the same editor with `restore=1` in the address. The
  server fills every field from the copy, including the body, checkboxes,
  selects and repeated fields such as photos. Nothing is saved until you press
  Save draft, Publish or Update.
- **Discard** posts the key to `POST /admin/autosave/discard`. It deletes the
  server copy and the browser copy, and leaves the form as it loaded.

If the copy's base `hash` is not the hash of the file now, the alert also says
that the post has changed since. Restore then shows your unsaved version and
the file on disk side by side, in the same layout as the conflict screen. From
there, Edit mine over the file (`restore=rebase`) opens the editor from the copy
with the file's current hash, so the next save overwrites the file on purpose.
Discard mine deletes the copy and opens the editor on the file.

With JavaScript on, the script also reads the browser copy for the key. It
offers that copy instead of the server's when it is newer than the server copy
and the file's `updated` time, and when it holds something the form does not.
Restore for a browser copy first posts its fields to `/admin/autosave`, so the
server has the copy, removes the browser copy, and then opens the editor with
`restore=1`. Both kinds of copy are restored by the server in the same way.

While the alert is shown, autosave is held. Typing does not overwrite the
offered copy on the server or in the browser. When you choose Discard, autosave
starts again and saves what you typed meanwhile. If you leave the page with
such changes, the browser asks whether to leave.

#### The Unsaved list

The Posts and Pages lists have an Unsaved tab (`/admin/posts?status=unsaved`,
`/admin/pages?status=unsaved`). It lists your copies of that type of document,
newest first, including new documents that were never saved. Each row shows the
copy's title, or the first words of its body, the post kind, the time it was
saved, and whether it is a new document or edits to an existing one.

- **Resume** opens the editor with `restore=1`. A copy of a new document opens
  `/admin/posts/new?kind=<kind>&autosave=<id>&restore=1`, or
  `/admin/pages/new?autosave=<id>&restore=1`. Saving it creates the document
  and deletes the copy.
- **Discard** deletes the copy and returns to the list.

The list works without JavaScript. A copy of a document that has since been
deleted has no Resume, only Discard.

#### Words written and writing goals

The editor credits the words each user writes to that user, and each user can
set a goal and a streak rule on Users > Writing goals. [Writing
goals](writing-goals.md) says what counts as a word, what counts as writing,
how goals and streaks work, and what the dashboard's Writing goal card shows.

The editor's Visibility field chooses Public or Unlisted. An unlisted post or
page:

- is served at its URL with a `noindex`
- federates to the followers with Public in `cc`
- is left off the home page, every archive and feed, the sitemap, search,
  `llms.txt` and IndexNow

A value the site does not recognize, such as a hand-typed
`visibility: private`, hides the post like a draft until you choose one.
[Unlisted posts](content.md#unlisted-posts) has the whole table.

## The trash

**Move to trash**, in the list and in the editor, moves a post, page or wiki
page to `content/_trash/`. The **Trash** tab of each list shows what is there.
**Restore** moves it back.

**Delete permanently**, in the Trash list and in the editor of a trashed
document, deletes one document. **Empty trash**, above the Trash list, deletes
every trashed document of that kind: posts, pages or wiki pages. Both first show
a confirmation, which works without JavaScript. It says how many documents and
comments are deleted, and whether a post was sent to the fediverse.

Only what the confirmation showed is deleted. A document that was restored or
changed after the confirmation was shown is left alone, and a message names it.
A document moved to the trash after that is left alone too. If a document cannot be
deleted, for example because its comment file cannot be read, the others are
deleted and the message says why that one was not.

Deleting a document permanently also deletes:

- its comments and webmentions, with the commenters' emails and address hashes.
  A comment or webmention that is still being checked is not stored.
- the location and the Micropub properties kept for it under `data/`
- the record of the webmentions it sent
- its cached share card
- every user's [autosaved copy](#autosaved-copies) of it

All but the autosaved copies are stored by permalink. What is stored under the
document's permalink is deleted, and so is what is still stored under an address
in its `redirect_from`. If another document, live or in the trash, has the same
address or names it in its own `redirect_from` or `aliases`, the data there is
kept for that document.

These stay:

- Uploads stay in the media library. A picture that the site copied from a cited
  page into `content/uploads/cited/` is removed when no other document names it.
- The fediverse replies, likes and boosts stay in the inbox log. If a new post
  later takes the same address, the replies in the log can appear on it, or wait
  for review, again. The delivery log stays too.
- The record of deleted object ids stays, so a new post at the same URL gets a
  new id. See
  [Deleting a trashed post permanently](federation.md#deleting-a-trashed-post-permanently).

While a published document is in the trash, its URL answers 410. After it is
deleted permanently, the URL answers 404, or follows a redirect if the site
declares one for it. If `content/` is in git, the file stays in the repository's
history.

## Wiki pages

**Wiki** in the menu, after Pages, holds the [wiki pages](content.md#wiki-pages).
**All wiki pages** at `/admin/wiki` lists them, drafts and trash included, as
**All pages** lists pages. **Add new** opens the editor.

The wiki editor is the page editor without the fields a wiki page does not
have:

- It has a title, which it requires, a slug and the body.
- Under **Address** it has the slug and **Aliases**. A wiki page's URL is the
  wiki base and the slug, so there is no **Permalink** field. **Aliases** takes
  other names for the page, separated by commas, and writes them as
  `aliases:`. The save drops an alias whose slug is the page's own, and refuses
  one that another wiki page already answers to. See
  [Aliases](content.md#aliases).
- It has no date, tags, categories, reply, location or kind of post.
- It keeps the description, the language, the visibility and the comments
  choice. No Discussion setting applies to wiki pages, so "Follow the site
  settings" leaves comments closed.

The editor saves to `content/wiki/{slug}.md`. It autosaves, previews through
the theme's `layouts/wiki.njk`, and hands its draft to plugin editor actions,
as the other editors do.

`/admin/wiki/new?slug={slug}&title={title}` opens the editor with the slug and
the title filled in. The **Create** button on a missing wiki page's 404 links
here. See [Creating a missing page](content.md#creating-a-missing-page).

The dashboard's **Wiki pages** tile counts the published, listed wiki pages.
The MCP tools `create_wiki_page`, `get_wiki_page` and `update_wiki_page` write
wiki pages from an MCP client. See [MCP](mcp.md).

### Unlinked mentions

Under the editor of a saved wiki page outside the trash, the **Unlinked
mentions** panel lists every post, page and wiki page that names the page in
plain text without linking to it. Drafts and scheduled posts are included. The
trash and the page itself are not.

A document is listed when its body contains the page's title or one of its
aliases as a whole word, in any case, and has no wiki link whose target
slugifies to the page's slug or an alias slug. A link to the page's URL or an
alias URL also counts as a link. These parts of the body do not count as a
mention:

- Markdown links and images, reference links and reference definitions.
- Wiki links, including a wiki link to another page.
- Code spans, fenced code blocks and indented code blocks.
- HTML tags, HTML blocks, and the text of an HTML `<a>` element.
- Bare URLs, autolinks, email addresses and fediverse handles.

Where names overlap, the longest wins: with the title `Gabe Newport` and the
alias `Gabe`, the text `Gabe Newport` is one mention of the title.

Each entry shows the document's title, which links to its editor, its status
(Published, Draft or Scheduled) and the text around the first mention. A
published post carries **Followers get an update**, because saving it sends
its followers an ActivityPub `Update`.

**Link** wraps the first mention in that document in `[[` and `]]`, as written:
`Gabe's hat` becomes `[[Gabe]]'s hat`. The rest of the body is not changed.
When the text does not slugify to the page's slug or an alias slug, as when
the file name is not the slug of the title, or when it contains `#`, the link
names the page's slug and keeps the text as its label:
`[[gabe|Gabriel Newport]]`. **Link all** does the same for every listed
document.

Linking saves each document through the editor's save path, as a save in its editor would, so
search, backlinks, webmentions and federation see the change as they see any
edit. It does not change a document's draft state. Each document is read again
when the button is pressed and its first mention is found in that text, so a
panel left open while the document changed does not write at an old position.
If the file on disk changed since the index last read it, the document is not
linked and an error says so. A flash message names the documents that were
linked.

## Users

`/admin/users` lists who may sign in. There is one role. Doc-5 puts any role
beyond admin out of scope for phase one.

The first admin comes from `/admin/setup` or from
[`geekity user add`](cli.md#creating-an-admin-from-the-command-line). Every
later admin comes from `/admin/users`. You can add a user with a password you
supply, or with one the server generates and shows once. The add form also asks
for your own password, and adds nobody if it is wrong.

The list only lists. Each row has:

- the username, with the archive URL under it
- the email address
- when the account was created
- Edit and Delete

Every field is on the user's own screen at `/admin/users/<id>`, with a label
beside each box. The screen covers:

- the account and its email address
- the public profile
- a link to Settings > Notifications, on your own page only
- your own password, on your own page only
- Delete, or a sentence that says why this account cannot be deleted

Each Save returns to the same screen, which shows the result.

**`data/users.json` is the source.** It has one entry per user with an id, a
username, an argon2 hash and a created time. A user may also have an email
address, notification preferences, writing goals, a public profile and the
[stored actor id](federation.md#a-users-stored-actor-id) they were published
under elsewhere. Ids and usernames are unique. A file with two entries that
share either one does not load: the server refuses it with the same error as a
file that will not parse, and names the repeated value. A new user also cannot
take a name that matches an existing one when case is ignored and dots count as
dashes, because such names share a key file in `data/keys`. A file that
already holds two such names, such as `Ada` and `ada`, still loads.

The server writes the file the same way as every file this CMS owns:

- It writes a temporary file beside it and renames it over the old one.
- The read and the write are one step that no other writer of that file can
  interrupt. If two admins add the same name at once, only one succeeds.
- The file has `0600` permissions, so only the account the site runs as can
  read it.

The file is in `data/`, not `content/`, because `content/` is published and in
git. Back it up. `data/geekity.db` can be deleted at any time and rebuilt, but
nothing can rebuild `data/users.json`.

Sessions stay in SQLite with the rest of the cache, so they are cheap to throw
away. A session names a user by id. The server checks it against
`data/users.json` on every admin request, so a session whose user no longer
exists is not a login. Deleting `data/geekity.db` signs everyone out and loses
nothing else. Restoring an old database cannot bring back a deleted account or
a changed password.

Each user created by this version also gets a random `uid` in
`data/users.json`, which is never given to anybody else. Sessions, password
reset links and app tokens record the `uid` of the user they were issued to,
and the server accepts one only while the user with that id has the same
`uid`. An id is reused when `data/users.json` is deleted and setup runs again,
or when an older copy of the file is restored and a user is added. In both
cases, a session, reset link or token issued to the earlier holder of the id
does not work for the new user. A user written by an earlier version has no
`uid`, and the server does not add one. Sessions, links and tokens issued to
that user before the upgrade also have none, so they keep working.

Setting a password, on the users screen or through a reset link, writes the
time of the change to the user's `sessionsValidAfter` in `data/users.json`. The
server refuses any session or password reset link created before that time,
even when an older copy of `data/geekity.db` brings its row back.

Passwords are hashed with argon2id through `node:crypto`, so there is no native
module to build. The hash runs on the thread pool, so a sign-in does not hold
up other requests. Each hash stores its cost parameters. If the parameters are
raised later, every stored password still verifies, and a right password on a
hash made at other costs is hashed again at the current ones. A hash that asks
for more than four times the current memory or passes is refused rather than
worked through.

A password is hashed in Unicode NFC, so the same password typed with composed
or combining accents is one password. Its length is counted in characters, not
UTF-16 units. A hash made before passwords were normalised still verifies
against the password as it was typed.

A session id is 256 random bits in a `HttpOnly; SameSite=Lax; Path=/` cookie.
When `baseUrl` is an `https` URL, the cookie is `Secure` and named
`__Host-geekity_session`. Over plain http it is `geekity_session`, as
[Session hardening](security.md#session-hardening) explains. A session lasts
`sessionLifetime`. The server deletes an expired session, not only ignores it.

Every mutating admin form carries a per-session CSRF token. The server refuses
a `POST` without a valid token with 403. This includes the login, setup and
password recovery forms. They get the token from an anonymous session that the
server creates when it first renders the form. An anonymous session lasts one
hour, or `sessionLifetime` if that is shorter, and creating one deletes every
expired session. If a form is sent after its anonymous session has expired, the
server shows the form again with a message to try again. Logging in discards
the anonymous session and starts a new one, so a planted session id cannot
become a logged-in one.

Adding a user enforces the same rules as `/admin/setup` and
`geekity user add`:

- a username of 1 to 64 letters, digits, dots, dashes or underscores
- a username that does not match an existing username when case is ignored and
  dots count as dashes
- a username other than `inbox`, in any case, because
  `content/_data/federation/inbox/` holds the site's inbox log
- a password of at least 8 characters

If you tick **Generate one instead**, the server makes the password with
`randomInt` over an alphabet with no `0`/`O` or `1`/`l`. It shows the password
once, on the page that answers the form, sent with `Cache-Control: no-store`.
The password never appears in a URL, a cookie, a browser's history or the
session store, and it is never stored in the clear. Reloading that page sends
the form again, which is refused because the username is taken, so it adds
nobody else. If you leave that page without copying the password, the only fix
is to delete the user and add them again.

Changing your own password asks for the current one first. It then ends **every
session that login has**, including the one you are using, and signs your
browser in again on a new session, so you stay signed in. People usually
change a password because someone else may have it. If the other browsers
stayed signed in, the change would fix nothing. For the same reason it
disconnects **every app connected to your account**, listed on Users >
Connected apps: IndieAuth, Micropub and MCP clients, and tokens you created
there. Each app's next request gets 401 `invalid_token`, and you connect it
again through the consent screen. The flash says how many sessions were signed
out and how many apps were disconnected.

The admin does not let you change another user's password. To give a colleague
a login, create a fresh account for them. This keeps the current-password check
meaningful. Whoever runs the server can set any user's password from a shell
with [`geekity user password`](cli.md#setting-a-password-from-the-command-line).

Deleting a user deletes their sessions. The server refuses any session that
survives the deletion, for example in a database restored from a backup,
because `data/users.json` no longer holds the user it names.

Deleting a user also retires their fediverse account. The server sends a
`Delete` of the user's actor, signed with their key, to their followers and to
the accepted relays. Mastodon then removes the account and its copies of the
user's posts. The key files in `data/keys` and the follower records in
`content/_data/federation/<username>/` stay on disk. The name is then retired:
`data/users.json` lists it under `retired`, and the server refuses a new user
with that name, or one that differs from it only by case or punctuation. A new
person under the old name would sign with the old key and reach the old
followers. A user who never had a key pair, because nothing ever asked for
their actor, is not retired, so you can delete and add them again.

The server refuses two deletions, and the table shows a Delete button only on
rows where neither applies:

- **The last remaining user.** A site with no users falls back into first-run
  setup, and the next person to reach `/admin` becomes its admin.
- **Your own account.** Deleting it would end the session doing the deleting,
  and there is no undo. Another admin can delete it for you.

Both rules are checked against `data/users.json` as the deletion writes it, so
two deletions sent at the same moment are judged one after the other.

**Given name and Family name** are optional. They split the display name the
way an address book wants it: the site author's
[vCard](public-site.md#socialspec-profile) uses them for `N`, the h-card prints
them as `p-given-name` and `p-family-name`, and the JSON-LD `Person` carries
them as `givenName` and `familyName`. Leave both empty and the vCard splits
the display name at its last word. Nothing else splits it.

**A profile's links** go one per line, either `Label | URL` or a bare URL that
is its own label. The URL is a path or an absolute `http(s)` URL with no
spaces, the same rule as a menu item's URL. The line format is the same in both
boxes, including the optional `rel` values at the end.
`Mastodon | https://example.social/@me | me` means the same here as on the
Navigation screen.

Every profile link is published with `rel="me"`, whether or not the line says
`me`. Mastodon uses `rel="me"` to verify a profile field that points back at
this site, and IndieAuth uses it to confirm the link is yours. Nothing else in
Geekity CMS reads it. Typing `| me` therefore adds nothing, and
`| me nofollow author` puts all three values on the rendered `rel`.

When the panel is saved, the server refuses a line that is not a link, or an
avatar that is not a path or an absolute `http(s)` URL, and names what to fix. The same rule applies to every profile read from
`data/users.json`, however it was written: a link whose URL is not a path or
an absolute `http(s)` URL is not rendered and does not appear in the box, and
neither does an avatar that breaks the rule.

A form with a problem returns a 400, with one message under each field, and
nothing is written. The add form keeps the submitted username. The password
forms keep nothing, because a password does not belong in rendered HTML.

The profile and email forms carry a hash of the stored value they were loaded
from. When that value has been saved since, from another tab or by another
admin, the save is refused with a 409 and nothing is written. The page shows
your version and the stored version side by side, and the form keeps what you
typed. Saving again from that page replaces the stored version. A save that
would store what is already there is not refused.

**An email address is optional.** You can set it on the add form, or inline on
any row, including another user's. With one role, every user already has every
permission, and an admin who has just added a colleague can enter their
address without waiting for them. A change needs your own password, and the
server sends the theme's `email-changed` notice to the previous address when
mail is set up. Clearing the box removes the address. The address never appears
on the public site.
`geekity user add ada --email ada@example.com` sets one from a shell.

An email address lets the user **get back in without a shell**, through
[password recovery](security.md#forgotten-passwords). It also receives the
notices that [a comment sends](comments.md#being-told-about-one). Beside the
address are the switches for those notices, one per event, on by default.
`data/users.json` stores a switch only when a user turns it off.

An older version kept accounts in a `users` table in the database. On the first
boot of this version, the server writes those rows into `data/users.json` with
their ids and hashes unchanged, so nobody has to log in again, and drops the
table. If `data/users.json` already exists, the server keeps it and ignores the
table.

To create a user from your own code, as the CLI does:

```ts
import { createUser } from '@geekity/cms';

await createUser({
  dataDir: 'data',
  username: 'ada',
  password: process.env.PASSWORD ?? '',
});
```

## Navigation

The site stores each menu under a name, and the theme requests menus by name.

**The site stores menus by name.** `content/_data/site.json` holds a `menus`
object keyed by the name of each menu. Each menu is an ordered list of items:

```json
{
  "menus": {
    "primary": [{ "label": "About", "url": "/about/" }],
    "footer": [
      { "label": "Colophon", "url": "/colophon/" },
      { "label": "Mastodon", "url": "https://example.social/@me", "rel": "me" }
    ]
  }
}
```

An item has a label, a URL and its `rel` values.

- The URL is a site-root path or an absolute `http(s)` URL. Anything else is
  refused.
- `rel` is one string that holds every value, such as `"me"` or
  `"nofollow noopener"`. It is present only when the item has a value. Values
  are lower case and each appears once. A theme prints the string as the whole
  of the link's `rel` attribute.

The values can be any HTML link types the site wants. Most menus use `me`.
Mastodon and the rest of the IndieWeb use it to verify that the site and the
profile it links belong to the same person. An item written `"me": true`, the
format from before `rel` held a list, is still read as `"rel": "me"`.

**The theme declares the areas it renders.** `theme.json` has an `areas` list.
Each entry has a `name`, which is the key under `menus`, and a `label` for
people to read:

```json
{ "areas": [{ "name": "primary", "label": "Site menu" }] }
```

The packaged theme declares `primary` ("Site menu") and `footer` ("Footer
links"). A theme that wants a third area declares it. If `areas` is missing or
unreadable, the theme declares no areas and still loads. The Navigation screen
then offers the packaged theme's areas. A site theme is laid over the packaged
one a file at a time. A theme that declares nothing has not overridden the
declaration, and its inherited `layouts/base.njk` still renders
`menus.primary` and `menus.footer`.

**A theme renders a menu by name.** Every template gets `menus`, keyed by the
same names. Each item is already marked `current` for the path being rendered.
A theme needs only `{% for item in menus.footer %}`, so a site theme can render
a menu that the packaged theme does not know about.

Every stored menu is on the context, not only the declared ones. The Navigation
screen reads the declaration. A menu that no template loops over is rendered
nowhere and kept. A site owner can therefore write the menu a theme will use
before switching to that theme.

**The menus are managed on `/admin/navigation`.** It is a top-level section
after Pages, not a settings page. A menu is content the site arranges, like its
pages, and the active theme decides the screen's shape. The screen shows two
lists:

1. The areas the active theme declares, in the theme's order and under its
   labels. An area the site has never filled in shows as an empty box.
2. Every other stored menu, under a heading that says this theme renders them
   nowhere. These menus are still editable, so you can write the menu a theme
   will use before switching to it. Each has a Delete button, which is the only
   way to remove a menu.

An area the theme declares can be emptied but not deleted. The theme still
requests that name, and the box stays for the next items.

Each menu is one box of `Label | URL` lines. The menu renders them in the order
typed and marks the item whose path matches the current page with
`aria-current`. A line may end in the link's `rel` values, one word each, as in
`Mastodon | https://example.social/@me | me` or
`A source | https://example.com/thing | nofollow noopener`.

The parser takes the values off the end of the line only when the last
bar-separated part reads as a list of `rel` values. A URL that contains a bar
keeps it. `Odd | /odd/?a=1|2` keeps its query string, because `2` is not a
word. The server refuses a line that is not an item and names it. The box
still holds every line that was submitted, and nothing is written. The Links
box on a profile takes the same line format.

**A menu name** is lower-case ASCII letters, digits and underscores, starting
with a letter, at most 32 characters. A theme writes the name after the dot,
as in `{% for item in menus.footer %}`. A dash is refused because after a dot
it is a minus sign: `menus.top-bar` renders nothing and raises no error.

The lower-case rule refuses confusable spellings. `Footer` is refused, not
converted to lower case, because `footer` and `Footer` would be two menus on
one screen that nobody could tell apart. A name the site already holds is
refused too, and the message says its box is already on the page.

The rule applies to a name someone types. A name that a `theme.json` declares
is a menu name by declaration, and the screen shows it as the theme spells it.
If the screen hid a declared area over its spelling, a site owner could not
fill in a menu their site renders.

There is no second source. A page cannot add itself to a menu. Each menu has
one screen to edit it on and one order, and the same link cannot appear twice.
To link a page, type a line for it. This includes the page a site serves as its
front page. Type it as `Home | /`, the URL a visitor lands on, not the
permalink that redirects there.

The menus live in `site.json`, so an Eleventy build renders the same ones. The
example config assembles them as `collections.menus`. See
[Navigation](theme/navigation.md) for how the default theme prints them. If a
hand-edited `site.json` has a `menus` value that is not an object of lists of
items, the site renders no menu and raises no error. A bad archive base falls
back the same way instead of taking the site down.

## Tags and categories

`/admin/tags` and `/admin/categories` list every term in use, each with two
counts and a link to its archive:

- **Posts**: what the public site lists under the term.
- **Files**: every file that carries the term, including drafts, scheduled
  posts and the trash.

Check **Files** before acting. It counts the files an action will rewrite.

You can rename, merge or delete a term. All three use the same operation.

- **Rename.** Type a new name into a row's field and press Rename. The server
  rewrites the front matter of every file that carries the term.
- **Merge.** Rename onto a term that already exists. The screen returns a
  question that names both counts, and only a confirmed form goes through. A
  merge cannot be undone by renaming back. A file that carried both terms keeps
  the target once, in the place it already had.
- **Delete.** The server removes the term from every file and changes nothing
  else.

Each action reports how many files it wrote. The files are the source of truth
(decision-1). The server re-reads and re-parses each file from disk before it
rewrites it, and does not use the index. The index can lag a moment behind a
hand edit, and a bulk rewrite based on it would undo that edit. The server
skips, counts and names in the message any file that is missing or does not
parse.

The server announces every rewrite the same way as an editor save. The index,
the feeds, the notify server and the fediverse all update. Each affected
published post gets one `Update`, because its hashtags changed. A term on many
published posts therefore causes many deliveries. Keep this in mind before you
rename a tag that half the archive carries.

A rename moves an archive, and someone may have linked to the old archive URL.
The server records the move in a `taxonomyRedirects` list of
`{ taxonomy, from, to }` entries in `content/_data/site.json`, with the rest of
the settings. The old archive URL and its feed then return `301` to the new
ones.

- The server collapses chains when it records them. `a → b` followed by
  `b → c` is stored as `a → c` and answered in one hop.
- A term that comes back into use is served, not redirected.
- Deleting a term drops every record that points at it, because a redirect to a
  404 is worse than the 404.

## Tools > Export

Tools > Export writes the same archive as
[`geekity export`](cli.md#exporting-a-site) and offers it as a download. The
archive always holds `content/`. An archive of a site with many uploads can
take minutes to write, so the export runs as the `site.export` job in the
background, and the request that starts it returns at once.

Before you start an export, the screen shows how many deliveries are waiting
in `data/queue.sqlite`. The archive never holds them. Before you move a site,
wait until the number is 0. When webmentions or pingbacks are waiting to be
checked, the screen also shows how many are in `data/webmention-checks.json`;
these are not in the archive either. The numbers are read when the page
loads, so load the page again to see them change.

To start an export:

1. Select **Include credentials** to put the credential files in the archive:
   `mail.json`, `akismet.json`, `tmdb.json`, `hcaptcha.json` and each plugin's `secrets.json`. Without it,
   they are left out, and you type them in again after an import.
2. Type your password. Every archive holds the actor keys, the password hashes
   and personal data, so the screen asks for the password again. A wrong or
   missing password queues nothing.
3. Select **Export**.

While the job waits or runs, the screen shows its state, the number of files
written out of the total, and the bytes written out of the total. The status
updates every few seconds without a page load until the job ends, and the
result then replaces it. Without JavaScript, select **Check again**. While an
export is queued or running, the screen does not offer a second one.

When the job finishes, the screen shows the number of files, the size, whether
credentials are included, which credentials were left out, any file under
`data/` that was left out because no declaration covers it, and any entry
under `content/` that was left out because it is not a regular file, such as
a symbolic link. **Download** sends
the archive with `Content-Disposition: attachment`. The download URL,
`/admin/tools/export/download`, is behind the admin sign-in like every other
admin URL.

The job writes the archive to `data/exports/`, whose class is `scratch`, so an
export never holds an earlier export. The folder keeps one archive:

- When an export finishes, the job deletes every other file in the folder.
- An archive is deleted 24 hours after it was written. The time is the one in
  its name. From that moment the screen and the download no longer offer it.
  The retention sweep, which runs every 6 hours, deletes the file if nobody
  opens the screen.

If the server stops during an export, the job runs again when the server
starts, and it writes a new archive. It deletes the temporary files that the
cut-off run left in `data/exports/`.
