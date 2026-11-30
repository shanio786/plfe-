import {AppError} from "./errors";

/**
 * One phone number, one person. At a gate somebody types 0300 1234567 while the
 * website sent +92 300 1234567 and a staff member wrote 00923001234567; unless
 * all three become the same stored value, the same visitor is registered three
 * times and the door queue starts arguing.
 *
 * Numbers are stored in E.164. Pakistani numbers written the local way are
 * understood; anything else must already carry its own country code.
 */
const DIGITS = /[^\d+]/g;

export function normalisePhone(input: unknown): string {
  const raw = String(input ?? "").trim().replace(DIGITS, "");
  if (!raw) throw new AppError(400, "Enter a phone number");
  let value = raw;
  if (value.startsWith("00")) value = `+${value.slice(2)}`;
  if (!value.startsWith("+")) {
    // Local forms: 03001234567, or 3001234567 without the trunk zero.
    if (/^0\d{9,10}$/.test(value)) value = `+92${value.slice(1)}`;
    else if (/^3\d{9}$/.test(value)) value = `+92${value}`;
    else throw new AppError(400, "Write the number as 03001234567, or with its country code as +92…");
  }
  const digits = value.slice(1);
  if (!/^\d{8,15}$/.test(digits)) throw new AppError(400, "That is not a usable phone number");
  if (digits.startsWith("92") && !/^923\d{9}$/.test(digits))
    throw new AppError(400, "A Pakistani mobile number looks like 03001234567 or +923001234567");
  return `+${digits}`;
}

/** 0300 1234567 — how the number is shown back to somebody at the gate. */
export function displayPhone(stored: string): string {
  const m = /^\+92(3\d{2})(\d{7})$/.exec(stored);
  return m ? `0${m[1]} ${m[2]}` : stored;
}
