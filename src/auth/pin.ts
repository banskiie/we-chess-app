import * as SecureStore from 'expo-secure-store';

const PIN_KEY = 'quick_unlock_pin';
const REMEMBERED_USER_KEY = 'remembered_username';

/**
 * How long a PIN is. Exactly four digits — the length people expect from a
 * phone lock, and short enough to stay quicker than typing a password, which
 * is the whole point of it.
 */
export const PIN_LENGTH = 4;

/**
 * A short code that releases the session already on this device.
 *
 * It is NOT a second credential: the password is still what authenticates you
 * to the server, and the PIN only decides whether this phone hands over the
 * token it is already holding. That is why it can be short — it guards local
 * access to a device you are holding, not an account on the internet.
 *
 * Stored in SecureStore, unhashed, and deliberately so. Hashing protects a
 * secret from whoever can read the store; here the token sits in that same
 * store, so anyone who can read the PIN can already read the thing it guards.
 * A hash would look like security without adding any, and would need a crypto
 * dependency (and a native rebuild) to do it.
 */
export async function setPin(pin: string): Promise<void> {
  await SecureStore.setItemAsync(PIN_KEY, pin);
}

export async function clearPin(): Promise<void> {
  await SecureStore.deleteItemAsync(PIN_KEY);
}

export async function hasPin(): Promise<boolean> {
  return (await SecureStore.getItemAsync(PIN_KEY).catch(() => null)) != null;
}

export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await SecureStore.getItemAsync(PIN_KEY).catch(() => null);
  return stored != null && stored === pin;
}

/** Whether a PIN is a shape we accept — exactly PIN_LENGTH digits. */
export function isValidPin(pin: string): boolean {
  return pin.length === PIN_LENGTH && /^[0-9]+$/.test(pin);
}

/**
 * Who this device last signed in as.
 *
 * Kept so signing out leaves the account REMEMBERED rather than forgotten: the
 * next launch greets them by name and asks for the PIN, instead of an empty
 * login form. The token stays in the store alongside it, which is what the PIN
 * actually releases — so forgetting the user and clearing the token are one
 * action, never one without the other (see forgetAccount).
 */
export async function setRememberedUser(username: string): Promise<void> {
  await SecureStore.setItemAsync(REMEMBERED_USER_KEY, username).catch(() => {});
}

export async function getRememberedUser(): Promise<string | null> {
  return SecureStore.getItemAsync(REMEMBERED_USER_KEY).catch(() => null);
}

export async function clearRememberedUser(): Promise<void> {
  await SecureStore.deleteItemAsync(REMEMBERED_USER_KEY).catch(() => {});
}
