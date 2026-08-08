/** Client + server shared password rules (Chrome breach warnings often mean weak/reused passwords). */

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const COMMON = new Set(
  [
    "password",
    "password123",
    "12345678",
    "123456789",
    "1234567890",
    "qwerty123",
    "admin123",
    "welcome1",
    "letmein",
    "iloveyou",
    "monkey123",
    "dragon",
    "master",
    "login",
    "abc123456",
    "passw0rd",
    "changeme",
    "admin-change-me",
  ].map((s) => s.toLowerCase()),
);

export function validatePasswordStrength(password: string): string | null {
  if (password.length < PASSWORD_MIN) {
    return `Пароль не короче ${PASSWORD_MIN} символов`;
  }
  if (password.length > PASSWORD_MAX) {
    return `Пароль не длиннее ${PASSWORD_MAX} символов`;
  }
  if (COMMON.has(password.toLowerCase())) {
    return "Слишком простой пароль — его часто находят в утечках";
  }
  const hasLower = /[a-zа-яё]/.test(password);
  const hasUpper = /[A-ZА-ЯЁ]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSpecial = /[^A-Za-zА-Яа-яЁё0-9]/.test(password);
  const classes = [hasLower, hasUpper, hasDigit, hasSpecial].filter(Boolean).length;
  if (classes < 3) {
    return "Нужны минимум 3 из: строчные, заглавные, цифры, спецсимволы";
  }
  if (/(.)\1{3,}/.test(password)) {
    return "Не используйте длинные повторы одного символа";
  }
  return null;
}
