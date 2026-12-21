import { createHash, randomBytes } from 'node:crypto';

export const SIGN_IN_LINK_TTL_DAYS = 7;

// 32 random bytes, base64url encoded
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const createSignInToken = (): string =>
  randomBytes(32).toString('base64url');

export const isValidSignInToken = (token: unknown): token is string =>
  typeof token === 'string' && TOKEN_PATTERN.test(token);

export const hashSignInToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');
