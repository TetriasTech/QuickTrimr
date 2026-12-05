import { recordLinkClass } from '@/components/admin/presentation';

export {
  RecordDate as CustomerDate,
  recordLinkClass as customerLinkClass,
} from '@/components/admin/presentation';

export function CustomerDirectoryLink() {
  // Full navigation runs the audited directory read for every visit.
  return (
    // eslint-disable-next-line @next/next/no-html-link-for-pages -- Bypass the app router cache for this protected read.
    <a href="/clients" className={recordLinkClass}>
      All customers
    </a>
  );
}
