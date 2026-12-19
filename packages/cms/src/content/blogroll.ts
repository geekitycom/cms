import type { Document } from './document.ts';

export const BLOGROLL_FRONT_MATTER_KEY = 'blogroll';

export function showsBlogroll(document: Document): boolean {
  return document.extra[BLOGROLL_FRONT_MATTER_KEY] === true;
}
