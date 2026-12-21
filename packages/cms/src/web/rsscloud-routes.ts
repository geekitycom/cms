import type { Hono } from 'hono';

import { RSSCLOUD_CALLBACK_PATH } from '../following/cloud.ts';
import type { FollowingService } from '../following/list.ts';
import { readBoundedForm } from './bounded-body.ts';
import type { GeekityEnv } from './env.ts';

const NOTIFICATION_MAX_BYTES = 8192;

const TEXT = { 'content-type': 'text/plain; charset=utf-8' } as const;

/**
 * The callback the site names when it asks an rssCloud server to notify it of
 * a change to a list it follows.
 *
 * The server confirms a registration by sending `challenge` here with a GET
 * and expecting it back as the body. It is echoed only for the address of a
 * list the site follows, so nobody can sign the site up for anything else.
 * A POST names the list that changed; any other URL is acknowledged and
 * dropped.
 */
export function mountRssCloudCallback(app: Hono<GeekityEnv>): void {
  const lists = (env: GeekityEnv['Variables']): readonly FollowingService[] => [
    env.following,
    env.blogroll,
  ];

  app.get(RSSCLOUD_CALLBACK_PATH, async (c) => {
    const url = c.req.query('url') ?? '';
    const challenge = c.req.query('challenge') ?? '';
    const followed = await Promise.all(lists(c.var).map((list) => list.follows(url)));
    if (challenge === '' || !followed.includes(true)) return c.notFound();
    return c.body(challenge, 200, TEXT);
  });

  app.post(RSSCLOUD_CALLBACK_PATH, async (c) => {
    const form = await readBoundedForm(c.req.raw, NOTIFICATION_MAX_BYTES);
    if (form === 'too-large') return c.body('Too large', 413, TEXT);
    if (form === 'malformed') return c.body('Bad form', 400, TEXT);
    const url = form['url'] ?? '';
    await Promise.all(lists(c.var).map((list) => list.notified(url)));
    return c.body('Thanks', 200, TEXT);
  });
}
