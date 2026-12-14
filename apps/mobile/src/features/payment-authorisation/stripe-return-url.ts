import { getMobileAppScheme } from '../../lib/app-identity.ts';

export function getStripeReturnUrl(): string {
  return `${getMobileAppScheme()}://stripe-redirect`;
}

export function isStripeReturnUrl(url: string): boolean {
  return url.split(/[?#]/, 1)[0] === getStripeReturnUrl();
}
