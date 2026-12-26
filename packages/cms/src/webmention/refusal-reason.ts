import { oneLineMessageOf } from '../util/errors.ts';
import { isRecord, nonEmptyStrings } from '../util/guards.ts';
import { decodeBody, readWithin } from './fetch-public.ts';

const MAX_BODY_BYTES = 16 * 1024;
const MAX_REASON_LENGTH = 300;

export async function refusalReason(response: Response): Promise<string | undefined> {
  const type = response.headers.get('content-type') ?? '';
  let said: string;
  try {
    const read = await readWithin(response, MAX_BODY_BYTES, 'refuse');
    if (read === undefined) return undefined;
    said = saidIn(decodeBody(read.body, type), type);
  } catch {
    return undefined;
  }

  const line = oneLineMessageOf(said.replace(/\s+/g, ' ').trim());
  if (line === '') return undefined;
  return line.length > MAX_REASON_LENGTH ? `${line.slice(0, MAX_REASON_LENGTH)}…` : line;
}

function saidIn(body: string, type: string): string {
  if (/^text\/plain\b/i.test(type)) return body;
  if (!/^application\/(?:[\w.-]+\+)?json\b/i.test(type)) return '';
  const answer: unknown = JSON.parse(body);
  if (!isRecord(answer)) return '';
  return [answer['error'], answer['error_description']].flatMap(nonEmptyStrings).join(': ');
}
