import { exportJwk, importJwk, signRequest } from '@fedify/fedify';
import { CryptographicKey, Person } from '@fedify/vocab';

import { testKeyPair } from './keys.ts';

export const BASE_URL = 'https://blog.example';
export const USER = 'blog';
const ACTOR = `${BASE_URL}/author/${USER}/`;

/** A public address, so the site reads it without asking a DNS server. */
export const ADA = 'https://93.184.216.34/users/ada';
export const ADA_KEY = `${ADA}#main-key`;

const keys = await testKeyPair(1);

export async function adaDocument(): Promise<string> {
  const ada = new Person({
    id: new URL(ADA),
    preferredUsername: 'ada',
    inbox: new URL(`${ADA}/inbox`),
    publicKey: new CryptographicKey({
      id: new URL(ADA_KEY),
      owner: new URL(ADA),
      publicKey: await importJwk(await exportJwk(keys.publicKey), 'public'),
    }),
  });
  return JSON.stringify(await ada.toJsonLd());
}

/** A `fetch` that answers for Ada's server, which asks `beforeRead` before it serves her actor. */
export function adasServer(
  document: string,
  beforeRead: () => Promise<void> = () => Promise.resolve(),
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === 'POST') return new Response('', { status: 202 });
    if (request.url !== ADA && request.url !== ADA_KEY) {
      return new Response('Not found.', { status: 404 });
    }
    await beforeRead();
    return new Response(document, { headers: { 'content-type': 'application/activity+json' } });
  };
}

export function followFromAda(): Promise<Request> {
  return signRequest(
    new Request(`${ACTOR}inbox/`, {
      method: 'POST',
      headers: { 'content-type': 'application/activity+json' },
      body: JSON.stringify({
        '@context': 'https://www.w3.org/ns/activitystreams',
        id: `${ADA}/follows/1`,
        type: 'Follow',
        actor: ADA,
        object: ACTOR,
      }),
    }),
    keys.privateKey,
    new URL(ADA_KEY),
  );
}
