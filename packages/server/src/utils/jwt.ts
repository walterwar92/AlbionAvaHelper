import crypto from 'crypto';

/**
 * Lightweight JWT implementation using HMAC-SHA256.
 * No external dependencies — suitable for a desktop app backend.
 *
 * In production, consider using `jsonwebtoken` or `jose` for
 * more complete JWT features (key rotation, RS256, etc).
 */

export interface JwtPayload {
  userId: string;
  name: string;
  iat: number;
  exp: number;
}

const SECRET = process.env.JWT_SECRET || 'albion-hud-dev-secret-change-in-production';
const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

// ─── Base64url helpers ──────────────────────────────────────────────────

function base64urlEncode(data: string): string {
  return Buffer.from(data, 'utf8')
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64urlDecode(str: string): string {
  let padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4;
  if (pad === 2) padded += '==';
  else if (pad === 3) padded += '=';
  return Buffer.from(padded, 'base64').toString('utf8');
}

function hmacSign(input: string): string {
  return crypto
    .createHmac('sha256', SECRET)
    .update(input)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

// ─── Token Operations ───────────────────────────────────────────────────

/**
 * Create a signed JWT token.
 */
export function createToken(userId: string, name: string): string {
  const header = base64urlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));

  const now = Math.floor(Date.now() / 1000);
  const payload: JwtPayload = {
    userId,
    name,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  };

  const payloadStr = base64urlEncode(JSON.stringify(payload));
  const signature = hmacSign(`${header}.${payloadStr}`);

  return `${header}.${payloadStr}.${signature}`;
}

/**
 * Verify and decode a JWT token.
 * Returns payload if valid, null if invalid or expired.
 */
export function verifyToken(token: string): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [header, payloadStr, signature] = parts;

    // Verify signature
    const expected = hmacSign(`${header}.${payloadStr}`);
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      return null;
    }

    // Decode & check expiry
    const payload: JwtPayload = JSON.parse(base64urlDecode(payloadStr));
    const now = Math.floor(Date.now() / 1000);

    if (payload.exp < now) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
