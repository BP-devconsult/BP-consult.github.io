// The fence around data that an agent reads (A2-19, X-rules on content as data). Text that came from an item, a title or the
// person's selection is put between two lines that hold a token chosen at random for each call, so the text cannot hold the
// line that closes the fence: the token is not known before the call, and a token that the text holds is never used.
import { randomBytes } from 'node:crypto';

/** A new token: sixteen hex characters (64 bits). */
export const newFenceToken = () => randomBytes(8).toString('hex');

/**
 * @param {string} body the data
 * @param {() => string} [newToken] gives a token; a stand-in in tests
 * @returns {string} the fence line, the data, the closing fence line
 */
export function fence(body, newToken = newFenceToken) {
  const text = String(body);
  let token = newToken();
  for (let tries = 0; text.includes(token) && tries < 100; tries += 1) token = newToken();
  if (text.includes(token)) throw new Error('No safe fence could be made.');
  return `--- content ${token} start ---\n${text}\n--- content ${token} end ---`;
}
