const dateTime = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Sydney',
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function CustomerDate({ value }: { value: string }) {
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>;
}

export const customerLinkClass =
  'font-medium text-primary underline underline-offset-4';

export function CustomerDirectoryLink() {
  // Full navigation runs the audited directory read for every visit.
  return (
    // eslint-disable-next-line @next/next/no-html-link-for-pages -- Bypass the app router cache for this protected read.
    <a href="/clients" className={customerLinkClass}>
      All customers
    </a>
  );
}
