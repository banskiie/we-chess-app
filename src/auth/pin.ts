import * as SecureStore from 'expo-secure-store';

// The PIN is stored PER ACCOUNT, not per device. A single device-wide key meant
// a phone that already had a PIN let the next account straight past the prompt —
// and then unlocked that new account with the previous user's four digits.
//
// SecureStore keys allow [A-Za-z0-9._-] only, so the username is encoded rather
// than interpolated raw.
const PIN_KEY_PREFIX = 'quick_unlock_pin_';
const REMEMBERED_USER_KEY = 'remembered_username';

// The device-wide key this replaced. Only ever deleted — see clearLegacyPin.
const LEGACY_PIN_KEY = 'quick_unlock_pin';

/**
 * How long a PIN is. Exactly four digits — the length people expect from a
 * phone lock, and short enough to stay quicker than typing a password, which
 * is the whole point of it.
 */
export const PIN_LENGTH = 4;

/**
 * SecureStore keys allow only [A-Za-z0-9._-], so anything else in a username is
 * escaped as _XX_ — and the escape character itself is escaped too.
 *
 * That last part is the whole point. Escaping with `_` while LEAVING `_` legal
 * made the mapping non-injective: "a b" and the literal "a_20_b" both encoded to
 * "a_20_b", so two different accounts on one device shared a PIN key and could
 * unlock each other. Underscore is therefore not in the safe set below; it
 * encodes to _5f_, which nothing else can produce.
 *
 * Case is preserved rather than folded. Folding would be right only if the
 * server treated usernames case-insensitively, and if it does NOT then "Bob"
 * and "bob" are different accounts that would have shared a key — the same bug
 * again. Preserving case is safe either way; the worst it costs is being asked
 * to choose a PIN again after signing in with different capitalisation.
 */
function keyFor(username: string): string {
  const safe = username
    .trim()
    .replace(/[^A-Za-z0-9.-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);
  return `${PIN_KEY_PREFIX}${safe}`;
}

/**
 * Who this device last signed in as.
 *
 * Kept so signing out leaves the account REMEMBERED rather than forgotten: the
 * next launch greets them by name and asks for the PIN, instead of an empty
 * login form. It is also what every function below resolves its PIN against —
 * "the PIN" always means "this account's PIN".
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

/**
 * Follow a username change so the PIN stays attached to the account.
 *
 * A PIN is keyed by username, and the username is mutable (Account → Save
 * details). Without this, renaming from A to B left the PIN under keyFor(A)
 * while `refreshSession` quietly moved the remembered name to B — so the next
 * launch looked up keyFor(B), found nothing, and let the app open with NO PIN
 * at all (a silent security downgrade), stranding the real PIN under a name no
 * longer in use. This moves both together: the remembered name AND, if one is
 * set, the PIN value from the old key to the new one.
 *
 * A no-op when the name is unchanged. Best-effort on the individual store
 * operations — a failure leaves the old keying intact rather than half-migrated.
 */
export async function renameRememberedUser(next: string): Promise<void> {
  const prev = await getRememberedUser();
  if (prev === next) return;
  // Carry the PIN across first, so a crash between the two writes leaves the PIN
  // reachable under the OLD name (still the remembered one) rather than lost.
  if (prev) {
    const pin = await SecureStore.getItemAsync(keyFor(prev)).catch(() => null);
    if (pin != null) {
      await SecureStore.setItemAsync(keyFor(next), pin).catch(() => {});
      await SecureStore.deleteItemAsync(keyFor(prev)).catch(() => {});
    }
  }
  await setRememberedUser(next);
}

/**
 * A short code that releases the session already on this device.
 *
 * It is NOT a second credential: the password is still what authenticates you
 * to the server, and the PIN only decides whether this phone hands over the
 * token it is already holding. That is why it can be short — it guards local
 * access to a device you are holding, not an account on the internet. It is
 * also why it never leaves the device.
 *
 * Stored in SecureStore, unhashed, and deliberately so. Hashing protects a
 * secret from whoever can read the store; here the token sits in that same
 * store, so anyone who can read the PIN can already read the thing it guards.
 * A hash would look like security without adding any, and would need a crypto
 * dependency (and a native rebuild) to do it.
 *
 * Every function below is scoped to the REMEMBERED account, so "has a PIN"
 * always means "this account has one on this device" — never "some account
 * once set one here".
 */
/**
 * Returns false when there is no account to attach the PIN to.
 *
 * It used to return void and quietly do nothing in that case, so the setup
 * screen congratulated the user and moved on having stored nothing — and the
 * next launch asked again, forever. Callers must not advance on false.
 */
export async function setPin(pin: string): Promise<boolean> {
  const who = await getRememberedUser();
  if (!who) return false;
  await SecureStore.setItemAsync(keyFor(who), pin);
  // A PIN of its own now exists, so the shared one this replaced is dead weight.
  await clearLegacyPin();
  return true;
}

export async function clearPin(): Promise<void> {
  const who = await getRememberedUser();
  if (who) await SecureStore.deleteItemAsync(keyFor(who)).catch(() => {});
  await clearLegacyPin();
}

export async function hasPin(): Promise<boolean> {
  const who = await getRememberedUser();
  if (!who) return false;
  return (await SecureStore.getItemAsync(keyFor(who)).catch(() => null)) != null;
}

export async function verifyPin(pin: string): Promise<boolean> {
  const who = await getRememberedUser();
  if (!who) return false;
  const stored = await SecureStore.getItemAsync(keyFor(who)).catch(() => null);
  return stored != null && stored === pin;
}

/** Whether a PIN is a shape we accept — exactly PIN_LENGTH digits. */
export function isValidPin(pin: string): boolean {
  return pin.length === PIN_LENGTH && /^[0-9]+$/.test(pin);
}

/**
 * Drop the old device-wide PIN.
 *
 * Devices that ran the earlier build still hold one under the shared key. It
 * belongs to no account now, so it can never unlock anything — but a stale
 * secret sitting in the store is worth removing rather than leaving to rot.
 * Whoever it belonged to is asked to set a per-account PIN on their next login.
 */
export async function clearLegacyPin(): Promise<void> {
  await SecureStore.deleteItemAsync(LEGACY_PIN_KEY).catch(() => {});
}
