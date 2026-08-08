/**
 * Have I Been Pwned k-anonymity check (range API).
 * Chrome «утечка пароля» usually means the password appeared in a public breach dump.
 */
export async function isPasswordPwned(password: string): Promise<boolean> {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password));
  const hex = [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  const prefix = hex.slice(0, 5);
  const suffix = hex.slice(5);
  const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
    headers: { "Add-Padding": "true" },
  });
  if (!res.ok) return false; // fail open if API down — strength rules still apply
  const text = await res.text();
  return text.split("\n").some((line) => line.startsWith(suffix));
}

export async function assertSafePassword(password: string): Promise<string | null> {
  const { validatePasswordStrength } = await import("@messenger/shared");
  const local = validatePasswordStrength(password);
  if (local) return local;
  try {
    if (await isPasswordPwned(password)) {
      return "Этот пароль найден в известных утечках (как предупреждает Chrome). Выберите другой.";
    }
  } catch {
    /* network */
  }
  return null;
}
