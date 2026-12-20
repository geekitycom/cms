# @geekity/plugin-riverwomp

A [Geekity CMS](https://github.com/geekitycom/cms/blob/main/packages/cms/README.md)
plugin that shows the site's blogroll as a live
[RiverWomp](https://river.wompland.com) blogroll. The blogs with the newest
posts come first, and each one opens to its latest items.

It applies to every page that
[shows the blogroll](https://github.com/geekitycom/cms/blob/main/docs/content.md#the-blogroll-page).
Those pages need no change.

## Before you start

RiverWomp serves a list only while someone there follows it. Sign in to
RiverWomp, choose **Add river**, and enter the address that **Blogroll (OPML)**
has on the site's Settings > Reading page. The two addresses must match
exactly. For any other address RiverWomp answers 403, and the page keeps the
plain list.

## Installing it

It works with every 0.x release of `@geekity/cms` from the one it was built
against, which its peer dependency names. Add the package to the site and to
`plugins` in the site's config:

```sh
pnpm add @geekity/plugin-riverwomp
```

```ts
import { defineConfig } from '@geekity/cms/config';
import riverwomp from '@geekity/plugin-riverwomp';

export default defineConfig({
  plugins: [riverwomp],
});
```

On Docker, add the package to the plugins folder instead:

```sh
docker compose exec geekity geekity plugin add @geekity/plugin-riverwomp
```

Or press **Add plugin** under `/admin/plugins` and enter
`@geekity/plugin-riverwomp`.

Then enable RiverWomp under `/admin/plugins`.

## Settings

| Setting          | Key      | What it does                                                                               |
| ---------------- | -------- | ------------------------------------------------------------------------------------------ |
| RiverWomp server | `server` | The address of the RiverWomp to use. `https://river.wompland.com` unless you run your own. |

The environment variable `GEEKITY_PLUGIN_RIVERWOMP__SERVER` overrides it.

## What it adds to the page

The plugin puts the element around the list that the CMS draws, and adds
RiverWomp's stylesheet and module to the `<head>` of those pages alone:

```html
<link
  rel="stylesheet"
  href="https://river.wompland.com/static/client/river.css"
/>
<script
  src="https://river.wompland.com/static/client/river-blogroll.js"
  type="module"
></script>

<river-blogroll opml="https://example.com/blogroll.opml">
  <ul>
    <li><a href="https://example.org/">Example blog</a></li>
  </ul>
</river-blogroll>
```

While the feeds load, RiverWomp's stylesheet hides the plain list for up to two
seconds, so a reader does not see one list replace the other. The plain list
shows if the feeds take longer, and stays when RiverWomp cannot load them. The
browser's console then says why. A reader without JavaScript sees the plain
list at once. The Markdown and Gemini versions of the page always have the
plain list.

A visitor's browser loads the stylesheet, the module and the feeds from the
RiverWomp server, and keeps a WebSocket open to it for updates. The server
therefore sees the visitor's IP address. If the site sends a Content Security
Policy, allow the server in `script-src`, `style-src` and `connect-src`, and
its `wss:` address in `connect-src`.

## Styling it

The blogroll takes the page's fonts and text colour. A rule in the site's own
stylesheet wins over RiverWomp's, which are all in a cascade layer. RiverWomp's
[embedding guide](https://river.wompland.com/embed) lists the custom properties
and class names.
