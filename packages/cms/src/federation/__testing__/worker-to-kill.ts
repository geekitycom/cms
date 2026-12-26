/**
 * A site in a process of its own, which takes one `Follow` and never finishes
 * handling it. It prints the inbox's answer once its handler waits.
 */
import '../../__testing__/stub-notify-pings.ts';
import { createCms, settleConfig } from '../../index.ts';
import { adaDocument, adasServer, BASE_URL, followFromAda } from './ada.ts';

const [, , contentDir = '', dataDir = ''] = process.argv;

let handlerWaits = (): void => undefined;
const waiting = new Promise<void>((resolve) => {
  handlerWaits = resolve;
});
let handling = (): boolean => false;
globalThis.fetch = adasServer(await adaDocument(), async () => {
  if (!handling()) return;
  handlerWaits();
  await new Promise<void>(() => undefined);
});

const cms = createCms(
  await settleConfig({ contentDir, dataDir, baseUrl: BASE_URL, watch: false, port: 0 }),
);
// The handler logs the Follow before it reads who sent it, and the signature
// check reads the same document before the Follow is logged.
handling = () => cms.admin.searchInboxActivities({ type: 'Follow' }, { limit: 1 }).total > 0;
await cms.serve();
const response = await cms.app.request(await followFromAda());
await waiting;
process.stdout.write(`answered ${String(response.status)}\n`);
