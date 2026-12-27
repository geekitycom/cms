import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { exportJwk, exportSpki, importJwk } from '@fedify/fedify';
import { Object as APObject, isActor } from '@fedify/vocab';

import { testKeyPair } from './__testing__/keys.ts';
import { heldContexts } from './contexts.ts';

const AS = 'https://www.w3.org/ns/activitystreams';
const SECURITY = 'https://w3id.org/security/v1';
const PEER = 'https://peer.example';
const ADA = `${PEER}/users/ada`;
const UNKNOWN = `${PEER}/contexts`;
const INLINE = {
  toot: 'http://joinmastodon.org/ns#',
  schema: 'http://schema.org#',
  featured: { '@id': 'toot:featured', '@type': '@id' },
  PropertyValue: 'schema:PropertyValue',
  value: 'schema:value',
};

const { publicKey } = await testKeyPair(1);
const publicKeyPem = await exportSpki(await importJwk(await exportJwk(publicKey), 'public'));

const NO_FETCH = {
  contextLoader: heldContexts,
  documentLoader: (url: string) => Promise.reject(new Error(`fetched ${url}`)),
};

function ada(context: unknown): Record<string, unknown> {
  return {
    '@context': context,
    id: ADA,
    type: 'Person',
    preferredUsername: 'ada',
    name: 'Ada',
    inbox: `${ADA}/inbox`,
    publicKey: { id: `${ADA}#main-key`, owner: ADA, publicKeyPem },
  };
}

async function read(context: unknown) {
  const actor = await APObject.fromJsonLd(ada(context), NO_FETCH);
  assert.ok(isActor(actor));
  const key = await actor.getPublicKey(NO_FETCH);
  return {
    name: actor.name?.toString(),
    inbox: actor.inboxId?.href,
    keyOwner: key?.ownerId?.href,
    hasKey: key?.publicKey != null,
  };
}

describe('an actor document', () => {
  for (const [server, context] of Object.entries({
    'that names only ActivityStreams and the security vocabulary': [AS, SECURITY],
    'of Mbin': [AS, SECURITY, UNKNOWN],
    'of Mastodon with the security vocabulary first': [SECURITY, AS, INLINE],
    'of Akkoma': [AS, `${PEER}/schemas/litepub-0.1.jsonld`, INLINE],
    'of Lemmy': ['https://join-lemmy.org/context.json', AS],
    'with an FEP context after the inline one': [
      AS,
      SECURITY,
      'https://purl.archive.org/socialweb/webfinger',
      'https://purl.archive.org/miscellany',
      INLINE,
      'https://w3id.org/fep/6757',
    ],
    'that names contexts with protected terms': [
      AS,
      SECURITY,
      'https://www.w3.org/ns/did/v1',
      'https://w3id.org/security/multikey/v1',
      'https://w3id.org/security/data-integrity/v2',
      'https://gotosocial.org/ns',
      'https://w3id.org/fep/c390',
      'https://w3id.org/fep/844e',
      INLINE,
    ],
    'with an unknown context after protected terms': [
      AS,
      'https://www.w3.org/ns/did/v1',
      'https://www.w3.org/ns/cid/v1',
      'https://w3id.org/security/multikey/v1',
      'https://w3id.org/security/data-integrity/v1',
      UNKNOWN,
    ],
    'with an unknown context before protected terms': [
      AS,
      UNKNOWN,
      'https://w3id.org/security/data-integrity/v2',
      'https://www.w3.org/ns/did/v1',
    ],
    'whose key terms come only from an unknown context': [AS, UNKNOWN],
    'whose key terms come only from a LitePub context at another path': [
      AS,
      `${PEER}/contexts/litepub-0.1.jsonld`,
    ],
    'whose key terms come only from the second security vocabulary': [
      AS,
      'https://w3id.org/security/v2',
    ],
  })) {
    it(`${server} reads with its name, inbox and key`, async () => {
      assert.deepEqual(await read(context), {
        name: 'Ada',
        inbox: `${ADA}/inbox`,
        keyOwner: ADA,
        hasKey: true,
      });
    });
  }

  it('reads by the inline context when an unknown one comes after it', async () => {
    const names = { name: 'http://schema.org/name', displayName: 'as:name' };
    const document = { ...ada([AS, SECURITY, names, UNKNOWN]), displayName: 'Ada Lovelace' };

    const actor = await APObject.fromJsonLd(document, NO_FETCH);

    assert.equal(actor.name?.toString(), 'Ada Lovelace');
  });
});
