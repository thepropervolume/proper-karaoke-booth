/** A custom handle is distinct from the account's private email identifier. */
export function canonicalAccountUsername(input: unknown): string | null {
  if (typeof input !== 'string' || /[\x00-\x1f\x7f]/.test(input)) return null;
  const username = input.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._-]{1,28}[A-Za-z0-9]$/.test(username) ? username.toLowerCase() : null;
}

