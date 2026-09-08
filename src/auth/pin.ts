import * as SecureStore from 'expo-secure-store';

const PIN_KEY = 'quick_unlock_pin';

/** How long a PIN may be. Four is the floor people expect; six is the ceiling
 *  before it stops being quicker than a password, which is the whole point. */
export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 6;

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

/** Whether a PIN is a shape we accept — digits only, within the length bounds. */
export function isValidPin(pin: string): boolean {
  return (
    pin.length >= PIN_MIN_LENGTH &&
    pin.length <= PIN_MAX_LENGTH &&
    /^[0-9]+$/.test(pin)
  );
}

// Whether the viewer has already been offered a PIN. Asking once per install is
// the point: an existing account that predates this feature should be told it
// exists, but someone who said no should not be asked again on every launch.
const PROMPT_KEY = 'quick_unlock_pin_asked';

export async function hasSeenPinPrompt(): Promise<boolean> {
  return (await SecureStore.getItemAsync(PROMPT_KEY).catch(() => null)) === '1';
}

export async function markPinPromptSeen(): Promise<void> {
  await SecureStore.setItemAsync(PROMPT_KEY, '1').catch(() => {});
}
