import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { sandbox } from '../admin/__testing__/harness.ts';
import { COMMENT_POST_PATH } from '../comments/form.ts';
import { COMMENT_FIELDS } from '../comments/submission.ts';
import { settingsOver } from '../__testing__/settings.ts';
import { DEFAULT_SITE_SETTINGS } from '../site/settings.ts';
import { writeSiteSettings } from '../__testing__/site-settings.ts';

const box = sandbox();
after(() => box.cleanup());

const BASE_URL = 'https://blog.example';
const POST = '/2026/09/hello/';

describe('the "email me about replies" box on a public post', () => {
  it('is drawn once the mail credential is saved, and on a form sent back as it was ticked', async () => {
    const contentDir = await box.dir('geekity-notify-field-content-');
    const dataDir = await box.dir('geekity-notify-field-data-');
    await writeSiteSettings({
      contentDir,
      settings: { ...DEFAULT_SITE_SETTINGS, base_url: BASE_URL, mail_provider: 'brevo' },
    });
    const file = path.join(contentDir, 'posts', 'hello.md');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      ['---', 'title: Hello', "date: '2026-09-02T09:00:00Z'", '---', '', 'Words.', ''].join('\n'),
    );
    const cms = await box.open({
      contentDir,
      dataDir,
      baseUrl: BASE_URL,
      now: () => new Date('2026-09-05T12:00:00Z'),
    });

    const before = await (await cms.app.request(POST)).text();
    assert.match(before, /<form[^>]*comment/, 'the post takes comments');
    assert.doesNotMatch(before, /id="comment-notify"/);

    await settingsOver({ contentDir, dataDir }).set(
      'mail',
      new Map([['brevo_api_key', 'xkeysib-secret']]),
      'admin',
    );

    const afterSaving = await (await cms.app.request(POST)).text();
    assert.match(afterSaving, /id="comment-notify"/);

    const refused = async (notify: string): Promise<string> => {
      const response = await cms.app.request(COMMENT_POST_PATH, {
        method: 'POST',
        body: new URLSearchParams({
          [COMMENT_FIELDS.post]: POST,
          [COMMENT_FIELDS.email]: 'ada@example.com',
          [COMMENT_FIELDS.body]: 'Good post.',
          [COMMENT_FIELDS.notify]: notify,
        }),
      });
      assert.equal(response.status, 400);
      return await response.text();
    };
    assert.match(await refused('1'), /<input id="comment-notify"[^>]* checked/);
    assert.match(await refused(''), /<input id="comment-notify"(?![^>]* checked)/);
  });
});
