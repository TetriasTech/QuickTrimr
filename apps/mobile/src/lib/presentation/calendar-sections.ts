const calendarDay = new Intl.DateTimeFormat('en-AU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export const localTime = new Intl.DateTimeFormat('en-AU', {
  timeStyle: 'short',
});

export function calendarSections<Row>(
  rows: readonly Row[],
  timestamp: (row: Row) => string,
  now = new Date(),
) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const relative = new Map([
    [calendarDay.format(yesterday), 'Yesterday'],
    [calendarDay.format(now), 'Today'],
    [calendarDay.format(tomorrow), 'Tomorrow'],
  ]);
  const sections = new Map<
    string,
    { key: string; title: string; data: Row[] }
  >();
  for (const row of rows) {
    const key = calendarDay.format(new Date(timestamp(row)));
    const section = sections.get(key);
    if (section) section.data.push(row);
    else
      sections.set(key, { key, title: relative.get(key) ?? key, data: [row] });
  }
  return Array.from(sections.values());
}
