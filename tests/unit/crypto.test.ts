import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, parseKey } from '../../server/lib/crypto';

const key = randomBytes(32).toString('base64');

describe('token encryption', () => {
  it('round-trips and never contains the plain text', () => {
    const secret = '1//0g-refresh-token-value';
    const sealed = encrypt(secret, key);
    expect(sealed).not.toContain(secret);
    expect(decrypt(sealed, key)).toBe(secret);
  });

  it('uses a fresh random IV every time', () => {
    expect(encrypt('same', key)).not.toBe(encrypt('same', key));
  });

  it('refuses the wrong key', () => {
    expect(() => decrypt(encrypt('x', key), randomBytes(32).toString('base64'))).toThrow();
  });

  it('detects tampering', () => {
    const sealed = encrypt('x', key);
    const raw = Buffer.from(sealed.slice(3), 'base64');
    raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 1;
    expect(() => decrypt(`v1:${raw.toString('base64')}`, key)).toThrow();
  });

  it('explains a bad key in plain words', () => {
    expect(() => parseKey('short')).toThrow(/too short/);
  });

  it('takes a base64 key as it is, and turns a host-generated value into a 32-byte key', () => {
    expect(parseKey(key)).toEqual(Buffer.from(key, 'base64'));
    const generated = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'; // 32 hex characters, like Render's Generate
    expect(parseKey(generated)).toHaveLength(32);
    expect(parseKey(generated)).toEqual(parseKey(` ${generated} `));
    expect(decrypt(encrypt('token', generated), generated)).toBe('token');
  });

  it('rejects unknown formats', () => {
    expect(() => decrypt('v9:abcd', key)).toThrow(/format/);
  });
});
