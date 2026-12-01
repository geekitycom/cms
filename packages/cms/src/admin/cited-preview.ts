import type { Context, Hono } from 'hono';

import {
  CITATION_PROPERTIES,
  citedHost,
  citeOf,
  citesAnImage,
  shownInFull,
} from '../content/citation.ts';
import type { CitedPage } from '../content/citation.ts';
import { CITED_PAGE_FIELDS, citedPageForm, LINK_CITED_PREFIX } from '../content/cited-page-form.ts';
import { isWebUrl } from '../content/enclosure.ts';
import { ADMIN_PREFIX } from '../site/admin-paths.ts';
import { trimmedField } from '../util/forms.ts';
import type { GeekityEnv } from '../web/env.ts';
import { citeMapOf } from '../webmention/cited-context.ts';
import type { CitedPicture } from '../webmention/cited-picture.ts';
import type { AdminRender } from './documents.ts';
import { ADMIN_TEMPLATES } from './templates.ts';

export const CITED_PREVIEW_PATH = `${ADMIN_PREFIX}/cited-preview`;

const CITING_PROPERTIES: readonly string[] = ['in-reply-to', ...CITATION_PROPERTIES];

export type CitedCardView = { readonly url: string; readonly name: string } & (
  | { readonly picture?: CitedPicture | undefined; readonly described: boolean }
  | { readonly unread: true }
);

export function citedCardView(
  property: string,
  url: string,
  context: (CitedPage & { readonly picture?: CitedPicture | undefined }) | undefined,
): CitedCardView {
  if (context === undefined) return { url, unread: true, name: `a page on ${citedHost(url)}` };
  const image = citesAnImage(context);
  const { picture } = context;
  return {
    url,
    name:
      context.name ??
      context.author?.name ??
      `${image ? 'An image from' : 'A page on'} ${citedHost(url)}`,
    picture,
    described: image && picture !== undefined && shownInFull(property, picture),
  };
}

export function mountCitedPreview(
  app: Hono<GeekityEnv>,
  { render }: { render: AdminRender },
): void {
  app.post(CITED_PREVIEW_PATH, async (c) => {
    const body = await c.req.parseBody();
    const property = trimmedField(body, 'property');
    const url = trimmedField(body, 'url');
    const prefix = trimmedField(body, 'fields') || property;
    if (
      !CITING_PROPERTIES.includes(property) ||
      ![LINK_CITED_PREFIX, ...CITING_PROPERTIES].includes(prefix) ||
      !isWebUrl(url)
    ) {
      return c.text('Give a web address and the field it is in.', 400);
    }
    const context = await contextOf(c, url);
    const page = citedPageForm(
      url,
      context === undefined ? undefined : citeOf(citeMapOf(url, context)),
    );
    return render(c, ADMIN_TEMPLATES.citedPreview, {
      property,
      prefix,
      citedPreviews: { [property]: citedCardView(property, url, context) },
      citedPageFields: CITED_PAGE_FIELDS,
      form: { previewHidden: false, citedAlt: '', title: '', citedPages: { [property]: page } },
    });
  });
}

async function contextOf(c: Context<GeekityEnv>, url: string) {
  const { replyContexts, siteAtRequestStart } = c.var;
  return replyContexts.known(url, siteAtRequestStart) ?? (await replyContexts.readNow(url));
}
