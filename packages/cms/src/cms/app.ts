import { Hono } from 'hono';

import { createAccessLog } from '../access-log.ts';
import { publicAdminBar } from '../admin/admin-bar.ts';
import { baselineSecurityHeaders, mountAdmin } from '../admin/index.ts';
import { crossOriginReads } from '../web/cors.ts';
import { createWriteGate } from '../drain.ts';
import type { WriteGate } from '../drain.ts';
import type { GeekityEnv } from '../web/env.ts';
import { mountFederation } from '../web/federation-routes.ts';
import { mountAuthorizationEndpoint } from '../admin/indieauth-consent.ts';
import { mountIndieAuthDiscovery } from '../web/indieauth-discovery.ts';
import { mountClientRegistration } from '../web/indieauth-registration.ts';
import { mountTokenEndpoint, mountTokenInfoEndpoints } from '../web/indieauth-token.ts';
import { mountMicropub } from '../micropub/endpoint.ts';
import { mountMicropubMedia } from '../micropub/media.ts';
import { mountMcp } from '../mcp/endpoint.ts';
import { pluginFederation } from '../web/plugin-federation.ts';
import { pluginPageTags } from '../web/page-tags.ts';
import { mountPluginRoutes, pluginLifecycle } from '../web/plugin-routes.ts';
import { leavingWriteGate } from '../supervisor/supervision.ts';
import type { Supervision } from '../supervisor/supervision.ts';
import { compression } from '../web/compression.ts';
import { mountRssCloudCallback } from '../web/rsscloud-routes.ts';
import { geminiTraffic } from '../web/gemini-traffic.ts';
import {
  maintenanceGate,
  mountHealth,
  mountPublicSite,
  mountWellKnown,
  redirectBy,
  redirectsUnderBasePath,
} from '../web/index.ts';
import { challengeWidgetOf } from '../forms/challenge.ts';
import { DEV_MODE } from '../settings/dev-mode.ts';
import { SITE } from '../site/namespace.ts';
import { drawnWith } from '../web/render-scope.ts';
import { serverError } from './server-error.ts';
import type { Booted } from './boot.ts';
import type { Services } from './services.ts';

export function createApp(
  { resolved, plugins, store, admin, settings }: Booted,
  services: Services,
  supervision: Supervision | undefined,
): { app: Hono<GeekityEnv>; writes: WriteGate } {
  const { content, federation } = services;
  const app = new Hono<GeekityEnv>();

  // A handler that throws is answered here rather than with Hono's plain-text
  // 500. The middleware above the handler still runs on the way out, so the
  // baseline and admin headers land on this response like any other.
  app.onError(serverError);

  // One line per request, before anything else is registered so that every
  // route is on it: /healthz, the federation endpoints, the admin and the
  // public site alike, and a request whose handler threw as well. Off unless
  // the site asked for it; `geekity serve` asks.
  if (resolved.accessLog) {
    app.use(
      '*',
      createAccessLog({
        config: resolved,
        ...(resolved.accessLogWriter === undefined ? {} : { write: resolved.accessLogWriter }),
      }),
    );
  }

  // Outside everything after it, so it compresses the body the client is
  // about to get, the error pages and the 503 included.
  if (resolved.compression) app.use('*', compression());

  const writes = createWriteGate({ baseUrl: resolved.baseUrl });
  app.use('*', writes.middleware);

  app.use('*', async (c, next) => {
    c.set('settings', settings);
    c.set('store', store);
    c.set('admin', admin);
    c.set('config', resolved);
    c.set('renderer', services.renderer);
    c.set('conversation', services.conversation);
    c.set('avatars', services.avatars);
    c.set('fonts', services.fonts);
    c.set('actorProfiles', services.actorProfiles);
    c.set('replyReview', services.replyReview);
    c.set('activityNotices', services.activityNotices);
    c.set('announce', (change) => content.announce(change));
    c.set('rescan', () => content.sync());
    c.set('delivery', services.delivery);
    c.set('federation', federation);
    c.set('jobs', services.jobs);
    c.set('relays', services.relays);
    c.set('webmentions', services.webmentions);
    c.set('replyContexts', services.replyContexts);
    c.set('learnHandles', services.learnHandles);
    c.set('siteRecords', services.siteRecords);
    c.set('mail', services.mail);
    c.set('notifications', services.notifications);
    c.set('following', services.following);
    c.set('blogroll', services.blogroll);
    c.set('redirects', services.redirects);
    c.set('maintenance', services.maintenance);
    c.set('indieauth', services.indieauth);
    c.set(
      'supervision',
      leavingWriteGate(supervision, () => writes.leave(c)),
    );
    const devMode = await settings.get(DEV_MODE.on);
    const mailConfigured = await services.mail.configured();
    const site = await settings.values(SITE);
    const challenge = await challengeWidgetOf(resolved.formChallenge);
    c.set('devMode', devMode);
    c.set('mailConfigured', mailConfigured);
    c.set('challengeWidget', challenge);
    c.set('siteAtRequestStart', site);
    await drawnWith({ devMode, mailConfigured, site, challenge }, next);
  });

  // Inside the middleware above, whose clock, time zone and store it reads.
  app.use('*', geminiTraffic);

  app.use(
    '*',
    pluginLifecycle(plugins, () => writes.refusing),
  );

  // The baseline on everything the CMS answers, admin and public alike, and
  // outside everything below so redirects, the 503, 404s and the onError 500
  // carry it too. The admin sets stricter values of its own inside it; none of
  // it restricts what a theme may reference.
  app.use('*', baselineSecurityHeaders);

  // And one on every redirect, whichever part of the CMS sent it.
  app.use('*', redirectBy);
  app.use('*', redirectsUnderBasePath);

  app.use('*', crossOriginReads);

  // Maintenance mode turns away everything after it but the health
  // checks, the admin and the theme's files, so it goes in front of all of
  // them: federation's inboxes included.
  app.use('*', maintenanceGate);

  app.get('/_geekity/health', (c) => c.json({ status: 'ok' }));

  // The health check a container orchestrator or an uptime monitor probes.
  // It goes on before federation, the admin and the public site,
  // so no permalink can ever shadow it.
  mountHealth(app);

  mountWellKnown(app);
  mountRssCloudCallback(app);

  mountIndieAuthDiscovery(app);
  mountClientRegistration(app);
  mountAuthorizationEndpoint(app);
  mountTokenEndpoint(app);
  mountTokenInfoEndpoints(app);
  // Micropub and its media endpoint, which stand on
  // those tokens.
  mountMicropub(app);
  mountMicropubMedia(app);
  mountMcp(app, resolved);

  // Federation goes on first. It answers its own paths and falls through on
  // every other, so putting it in front costs the rest of the app nothing and
  // is the only place it can go: the public site claims every unmatched path
  // in its not-found handler.
  mountFederation(app, federation, {
    plugins: pluginFederation({
      registry: plugins,
      canonical: federation,
      kv: services.federationKv,
      refusals: services.inboxRefusals,
      inboxLimit: services.inboxLimit,
      allowPrivateAddress: resolved.federation.allowPrivateAddress ?? false,
    }),
  });

  // The admin goes on before the public site, for the same reason.
  mountAdmin(app);
  mountPluginRoutes(app, plugins);
  mountPublicSite(app, { adminBar: publicAdminBar, pageTags: pluginPageTags });

  return { app, writes };
}
