/**
 * The `clientRequestId` of the add-token (digitise) that created each token, by the token's token
 * unique reference. A token does not carry it, so the app keeps it: "Remove token" names the add-token
 * attempt with `wallet.deactivateDigitise(clientRequestId)`, and the SDK removes the token from this
 * phone when the server says `APPROVED`.
 *
 * A token with no recorded id (added before the app kept them) is removed with
 * `wallet.deactivateToken(tokenUniqueReference)` instead.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DigitiseResult } from 'veyra-sdk-react-native';

const STORAGE_KEY = 'VeyraBankCardRequestIds';

/**
 * The token a digitise added and the id it was sent with, or null when it added no token. `APPROVED`
 * covers both response codes: a token that still needs activating is on the phone too.
 */
export function cardRequestId(
  result: Pick<DigitiseResult, 'responseStatus' | 'tokenUniqueReference' | 'clientRequestId'>
): [tokenUniqueReference: string, clientRequestId: string] | null {
  if (result.responseStatus !== 'APPROVED' || !result.tokenUniqueReference || !result.clientRequestId) return null;
  return [result.tokenUniqueReference, result.clientRequestId];
}

async function readAll(): Promise<Record<string, string>> {
  const stored = await AsyncStorage.getItem(STORAGE_KEY);
  return stored ? (JSON.parse(stored) as Record<string, string>) : {};
}

/** Remembers the attempt's id when the digitise added a token. */
export async function recordCardRequestId(
  result: Pick<DigitiseResult, 'responseStatus' | 'tokenUniqueReference' | 'clientRequestId'>
): Promise<void> {
  const entry = cardRequestId(result);
  if (!entry) return;
  const all = await readAll();
  all[entry[0]] = entry[1];
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

/** The id of the add-token that created the token, or null when none was recorded. */
export async function getCardRequestId(tokenUniqueReference: string): Promise<string | null> {
  return (await readAll())[tokenUniqueReference] ?? null;
}

/** Forgets the token's id once the token is removed. */
export async function forgetCardRequestId(tokenUniqueReference: string): Promise<void> {
  const all = await readAll();
  delete all[tokenUniqueReference];
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}
