import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';

import { HANDLES_FILE } from '../content/handles.ts';
import { SITE } from '../site/namespace.ts';
import { ADA, BASE, site, useSignedInbox, web } from './__testing__/signed-inbox.ts';
import { handleLearner } from './handles.ts';

useSignedInbox();

describe('learning the handles a post names', () => {
  it('warns about a damaged handles.json, leaves it alone and lets the save go on', async () => {
    web['https://remote.example/.well-known/webfinger?resource=acct%3Aada%40remote.example'] = {
      subject: 'acct:ada@remote.example',
      links: [{ rel: 'self', type: 'application/activity+json', href: ADA.id }],
    };
    const { cms, contentDir } = await site();
    const file = path.join(contentDir, ...HANDLES_FILE.split('/'));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, '{"a@b.example": {},}');
    const warned: string[] = [];
    const values = await cms.settings.values(SITE);
    const context = cms.federation.createContext(new URL(BASE), {
      ...cms,
      site: values,
      cited: () => undefined,
    });
    const learn = handleLearner(() => Promise.resolve(context), {
      warn: (message) => warned.push(message),
    });

    await learn('Hello @ada@remote.example.');

    assert.equal(warned.length, 1);
    assert.match(warned[0] ?? '', /@ada@remote\.example.*handles\.json/);
    assert.equal(await readFile(file, 'utf8'), '{"a@b.example": {},}');
  });
});
