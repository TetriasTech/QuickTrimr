/** Convert a nonnegative protobuf Duration from Routes to display minutes. */
export function routeDurationMinutes(duration: string): number | null {
  const parts = /^(0|[1-9]\d*)(?:\.(\d{1,9}))?s$/.exec(duration);
  if (!parts) return null;
  const seconds = Number(parts[1]);
  if (!Number.isSafeInteger(seconds)) return null;
  // Check the fraction as digits so a subsecond remainder cannot round to zero.
  return (
    Math.floor(seconds / 60) +
    (seconds % 60 !== 0 || /[1-9]/.test(parts[2] ?? '') ? 1 : 0)
  );
}
