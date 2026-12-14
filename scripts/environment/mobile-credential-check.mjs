export function jwtClaims(token) {
  const payload = token.split('.')[1];
  if (!payload) return undefined;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url'));
  } catch {
    return undefined;
  }
}

export function privateCredentialKinds(text) {
  const kinds = [];
  if (/\b(?:sk|rk)_(?:test|live)_[A-Za-z0-9]{8,}\b/.test(text))
    kinds.push('Stripe API credential');
  if (/\bwhsec_[A-Za-z0-9]{8,}\b/.test(text))
    kinds.push('Stripe signing secret');
  if (/\bsb_secret_[A-Za-z0-9_-]{8,}\b/.test(text))
    kinds.push('Supabase secret key');
  for (const [token] of text.matchAll(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g)) {
    if (jwtClaims(token)?.role === 'service_role') {
      kinds.push('Supabase service-role JWT');
      break;
    }
  }
  return kinds;
}
