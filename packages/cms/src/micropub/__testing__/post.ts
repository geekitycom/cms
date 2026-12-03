import type { Cms } from '../../index.ts';

export async function postAndSettleDelivery(
  cms: Cms,
  endpoint: string,
  init: Omit<RequestInit, 'method'>,
): Promise<Response> {
  const response = await cms.app.request(endpoint, { ...init, method: 'POST' });
  await cms.delivery.settled();
  return response;
}
