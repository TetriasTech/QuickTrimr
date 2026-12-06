import { DetailPanel, PageHeader } from '@/components/admin/layout';
import {
  Money,
  RecordDate,
  recordLinkClass,
  StatusBadge,
} from '@/components/admin/presentation';
import { BookingFacts } from '@/features/bookings/booking-presentation';
import {
  BookingPaymentSummary,
  BookingRecordPanels,
  BookingRecordSections,
} from '@/features/bookings/detail-screen';

import { ResolveDisputeAction } from './resolve-dispute-action';

import type { ResolutionView } from './resolution-context';
import type { AdminGetDisputeDetailResponse as Detail } from '@quicktrimr/validation';

export function DisputeQueueLink() {
  return (
    // eslint-disable-next-line @next/next/no-html-link-for-pages -- Run a fresh audited queue read.
    <a href="/disputes" className={recordLinkClass}>
      Dispute queue
    </a>
  );
}

export function DisputeDetail({
  detail,
  hasCursor,
  resolution,
}: {
  detail: Detail;
  hasCursor: boolean;
  resolution?: ResolutionView | null;
}) {
  const { dispute, bookingRecord, latestPayment } = detail;
  const category = dispute.reasonCategory?.replaceAll('_', ' ');
  return (
    <>
      <DisputeQueueLink />
      <PageHeader
        title="Dispute record"
        description={dispute.disputeId}
        actions={<StatusBadge kind="dispute" status={dispute.status} />}
      />
      <DetailPanel title="Dispute report">
        <BookingFacts
          rows={[
            [
              'Opened (Sydney)',
              <RecordDate key="opened" value={dispute.createdAt} />,
            ],
            [
              'Reason',
              category ? (
                <span className="first-letter:uppercase block">{category}</span>
              ) : (
                'Unavailable'
              ),
            ],
            [
              'Held earning',
              dispute.heldEarningCents === null ? (
                '—'
              ) : (
                <Money key="held" amount={dispute.heldEarningCents} />
              ),
            ],
          ]}
        />
        <div className="mt-4 border-t pt-4">
          <h3 className="text-xs text-muted-foreground">Description</h3>
          <p className="mt-1 whitespace-pre-wrap wrap-anywhere text-sm">
            {dispute.description ?? 'No description recorded.'}
          </p>
        </div>
      </DetailPanel>
      {resolution !== undefined && (
        <ResolveDisputeAction
          key={JSON.stringify([dispute.disputeId, resolution])}
          disputeId={dispute.disputeId}
          context={resolution}
        />
      )}
      <BookingRecordPanels
        detail={bookingRecord}
        customerName={dispute.customer.displayName}
        barberName={dispute.barber.displayName}
      />
      {bookingRecord.section !== 'payments' && (
        <BookingPaymentSummary payment={latestPayment} />
      )}
      <BookingRecordSections
        detail={bookingRecord}
        hasCursor={hasCursor}
        href={(section, cursor) => {
          const query = new URLSearchParams({ section });
          if (cursor) query.set('cursor', cursor);
          return `/disputes/${dispute.disputeId}?${query}#booking-records`;
        }}
      />
    </>
  );
}
