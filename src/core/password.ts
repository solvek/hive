/** Letters and digits a password may use: no l, I, O, o, and no 0 or 1. */
const ALPHABET = "abcdefghijkmnpqrstuvwxyz" + "ABCDEFGHJKLMNPQRSTUVWXYZ" + "23456789";
const LENGTH = 16;
/** The largest multiple of the alphabet size that fits in a byte; bytes at or above it are skipped. */
const LIMIT = 256 - (256 % ALPHABET.length);

/** Makes a random 16-character password without modulo bias. */
export function generatePassword(
  random: (bytes: Uint8Array<ArrayBuffer>) => void = (bytes) => crypto.getRandomValues(bytes),
): string {
  let password = "";
  const buffer = new Uint8Array(LENGTH);
  while (password.length < LENGTH) {
    random(buffer);
    for (const byte of buffer) {
      if (byte >= LIMIT || password.length === LENGTH) continue;
      password += ALPHABET.charAt(byte % ALPHABET.length);
    }
  }
  return password;
}
