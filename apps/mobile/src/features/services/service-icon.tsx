import { Image } from 'expo-image';

// Original 24-point artwork. Distinct silhouettes keep the five filters legible at small sizes.
const artwork: Record<string, string> = {
  all: '<rect x="4" y="4" width="6" height="6" rx="1.4"/><rect x="14" y="4" width="6" height="6" rx="1.4"/><rect x="4" y="14" width="6" height="6" rx="1.4"/><rect x="14" y="14" width="6" height="6" rx="1.4"/>',
  haircut:
    '<circle cx="6" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><path d="m8.5 8.7 12 11.3M8.5 15.3l12-11.3M12 12l1.6 1.5"/>',
  skin_fade:
    '<path d="M6 3h12v4H6zm1 4h10v10a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2zm5 12v3M9 3v2m3-2v2m3-2v2m-3 6v3"/>',
  beard_trim:
    '<path d="M4.5 8v6l1.6 4 5.9 3 5.9-3 1.6-4V8l-3 3-2.3-1.5L12 11l-2.2-1.5L7.5 11zM10 15h4m-2 2v1"/>',
  haircut_beard:
    '<path d="m4 10 .7-4.6L8.8 6 11 3l2.2 3 4.1-.6.7 4.6v4l-2 4-5 2-5-2-2-4zm3 4 2-1 2 1 2-1 2 1m-6 2h4m6-12v4m-2-2h4"/>',
  skin_fade_beard:
    '<path d="M3 4h8v3H3zm1 3h6v9H4zm3 9v4m0-10v3m6 1 2 1 2-1 2 1 2-1v3l-1 2-3 1.5-3-1.5-1-2zm2-8h4m-2-2v4"/>',
};

export function ServiceIcon({
  service,
  color,
  size = 20,
}: {
  service: string;
  color: string;
  size?: number;
}) {
  const key = service
    .toLowerCase()
    .replace(/\+/g, ' ')
    .trim()
    .replace(/[\s-]+/g, '_');
  const path = Object.hasOwn(artwork, key) ? artwork[key] : artwork.haircut;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  return (
    <Image
      source={{ uri: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` }}
      accessible={false}
      style={{ width: size, height: size }}
    />
  );
}
