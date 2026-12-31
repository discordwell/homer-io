import { createHmac, timingSafeEqual } from 'crypto';
import { config } from '../config.js';

/** What a signature allows. One made for a photo opens no account. */
type Purpose = 'file' | 'phone';

/** Signs `text` for a purpose until a time in seconds, for links that carry their own permission. */
export function sign(purpose: Purpose, text: string, until: number): string {
  return createHmac('sha256', config.jwt.secret).update(`${purpose}\n${text}\n${until}`).digest('base64url');
}

export function isSigned(purpose: Purpose, text: string, until: number, signature: string): boolean {
  const given = Buffer.from(signature);
  const right = Buffer.from(sign(purpose, text, until));
  return given.length === right.length && timingSafeEqual(given, right) && until * 1000 > Date.now();
}
