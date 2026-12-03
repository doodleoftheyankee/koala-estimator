import 'server-only';
// The ServiceMinder API key at rest. The owner pastes it once; the server seals it with
// SERVICEMINDER_KEY_SECRET (an environment variable only the server has, never sent to a browser)
// before it is stored, and opens it only to call ServiceMinder. AES-256-GCM with a key derived from
// the secret (HKDF-SHA256) and a fresh 12-byte nonce each time; the result is
// v1.<nonce>.<tag>.<ciphertext> in base64url, the shape the database accepts
// (serviceminder_connection.api_key_sealed). Without the same secret it opens to nothing, and a
// changed value never opens. The app shows only the last 4 characters of the key.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** What the database stores: v1.<nonce>.<tag>.<ciphertext>, base64url. */
export const SEALED_SHAPE = /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const AAD = Buffer.from('koala:serviceminder-api-key:v1');

function keyFrom(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'koala-serviceminder', 'api-key-v1', 32));
}

/** The key sealed for storage. Throws without a secret (the caller checks for one first). */
export function sealApiKey(apiKey: string, secret: string): string {
  if (!secret) throw new Error('SERVICEMINDER_KEY_SECRET is not set');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(secret), iv);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/** The key again, or null: no secret, another secret, or not a value sealApiKey made. */
export function openApiKey(sealed: string, secret: string): string | null {
  if (!secret || !SEALED_SHAPE.test(sealed)) return null;
  const [, iv, tag, ct] = sealed.split('.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret), Buffer.from(iv!, 'base64url'));
    decipher.setAAD(AAD);
    decipher.setAuthTag(Buffer.from(tag!, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ct!, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** All the app ever shows of the key. */
export function lastFour(apiKey: string): string {
  return apiKey.trim().slice(-4);
}
