import { Image } from 'expo-image';

export function LineIcon({
  artwork,
  color,
  size = 20,
}: {
  artwork: string;
  color: string;
  size?: number;
}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${artwork}</svg>`;
  return (
    <Image
      source={{ uri: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` }}
      accessible={false}
      style={{ width: size, height: size }}
    />
  );
}
