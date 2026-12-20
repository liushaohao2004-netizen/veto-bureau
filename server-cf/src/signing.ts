import { ed25519 } from '@noble/curves/ed25519.js';

// Prepare the library's public base-point table at isolate startup, outside the first request.
ed25519.Point.BASE.precompute(6, false);

export function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function signer(encoded: string) {
  if (typeof encoded !== 'string' || !/^[\w-]{43}$/.test(encoded)) throw new Error('签名配置无效');
  const raw = atob(encoded.replaceAll('-', '+').replaceAll('_', '/') + '=');
  const seed = Uint8Array.from(raw, char => char.charCodeAt(0));
  if (seed.length !== 32 || base64url(seed) !== encoded) throw new Error('签名配置无效');
  const public_key = base64url(ed25519.getPublicKey(seed));
  return {
    public_key,
    entitlement(user_id: string, lifetime: boolean) {
      const bytes = new TextEncoder().encode('veto-bureau:lifetime:v1:' + user_id);
      const signature = lifetime ? base64url(ed25519.sign(bytes, seed)) : null;
      return { user_id, lifetime, signature, public_key };
    },
  };
}
