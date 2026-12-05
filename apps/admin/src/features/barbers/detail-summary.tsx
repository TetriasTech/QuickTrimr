import { DetailPanel } from '@/components/admin/layout';
import { RecordDate, StatusBadge } from '@/components/admin/presentation';

import type { AdminReadBarberDetailResponse as Detail } from '@quicktrimr/validation';
import type { ReactNode } from 'react';

const blockers = {
  connect_incomplete: 'Stripe Connect is incomplete or restricted',
  no_eligible_services: 'No active service with an eligible price',
  public_profile_incomplete: 'Public profile is incomplete',
  barber_suspended: 'Barber is suspended',
  available_now_cooldown: 'Available Now cooldown is active',
  no_live_session: 'No active Available Now session',
  scheduled_area_missing: 'Scheduled service area is incomplete',
} satisfies Record<
  Detail['discoverability']['scheduled']['blockers'][number],
  string
>;

const requirements = {
  identity: 'Identity verification',
  business: 'Business details',
  payout_setup: 'Payout setup',
  terms: 'Terms acceptance',
  other: 'Other Stripe requirement',
} as const;

export function BarberFacts({
  rows,
}: {
  rows: readonly (readonly [string, ReactNode])[];
}) {
  return (
    <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
          <dd className="mt-1 wrap-anywhere text-sm">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SearchEligibility({
  title,
  mode,
}: {
  title: string;
  mode: Detail['discoverability']['scheduled'];
}) {
  return (
    <div className="space-y-2 rounded-lg border bg-muted/20 p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-sm font-medium">
        {mode.blockers.length
          ? 'Excluded from search'
          : mode.demoted
            ? 'Eligible · shown after non-restricted barbers'
            : 'Eligible for matching searches'}
      </p>
      {mode.blockers.length > 0 && (
        <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
          {mode.blockers.map((blocker) => (
            <li key={blocker}>{blockers[blocker]}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ConnectSummary({ connect }: { connect: Detail['connect'] }) {
  const snapshot = connect.requirements;
  return (
    <DetailPanel title="Stripe Connect">
      <BarberFacts
        rows={[
          [
            'Account status',
            <StatusBadge
              key="status"
              kind="verification"
              status={connect.status}
            />,
          ],
          ['Charges', connect.chargesEnabled ? 'Enabled' : 'Disabled'],
          ['Payouts', connect.payoutsEnabled ? 'Enabled' : 'Disabled'],
          [
            'Requirements checked (Sydney)',
            connect.requirementsCheckedAt ? (
              <RecordDate key="checked" value={connect.requirementsCheckedAt} />
            ) : (
              'Unavailable'
            ),
          ],
        ]}
      />
      <div className="mt-4 space-y-2 border-t pt-4 text-sm">
        {!connect.linked ? (
          <p>Stripe Connect setup is incomplete.</p>
        ) : !snapshot ? (
          <p>Requirements will appear after the next successful Stripe sync.</p>
        ) : snapshot.actionDue.length + snapshot.underReview.length === 0 ? (
          <p>No outstanding requirements reported at the last sync.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-4">
            {snapshot.actionDue.map((item) => (
              <li key={`due-${item}`}>{requirements[item]} · Action due</li>
            ))}
            {snapshot.underReview.map((item) => (
              <li key={`review-${item}`}>
                {requirements[item]} · Awaiting Stripe review
              </li>
            ))}
          </ul>
        )}
      </div>
    </DetailPanel>
  );
}

function ReliabilitySummary({ standing }: { standing: Detail['standing'] }) {
  return (
    <DetailPanel title="Reliability">
      <BarberFacts
        rows={[
          [
            'Effective level',
            <StatusBadge
              key="effective"
              kind="reliability"
              status={standing.level}
            />,
          ],
          [
            'Automatic level',
            standing.automaticLevel ? (
              <StatusBadge
                key="automatic"
                kind="reliability"
                status={standing.automaticLevel}
              />
            ) : (
              'Unavailable'
            ),
          ],
          [
            'Admin override',
            standing.overrideLevel ? (
              <StatusBadge
                key="override"
                kind="reliability"
                status={standing.overrideLevel}
              />
            ) : (
              'None'
            ),
          ],
          [
            'Override deadline',
            standing.overrideUntil ? (
              <RecordDate key="override-end" value={standing.overrideUntil} />
            ) : (
              'None recorded'
            ),
          ],
          ['Current offences', standing.offenceCount ?? 'Unavailable'],
          [
            'Suspension review',
            standing.reviewEligible === null
              ? 'Unavailable'
              : standing.reviewEligible
                ? 'Threshold met'
                : 'Below threshold',
          ],
          [
            'Available Now cooldown ends',
            standing.cooldownUntil ? (
              <RecordDate key="cooldown" value={standing.cooldownUntil} />
            ) : (
              'Inactive'
            ),
          ],
          [
            'Next scheduled check',
            standing.nextChangeAt ? (
              <RecordDate key="change" value={standing.nextChangeAt} />
            ) : (
              'None scheduled'
            ),
          ],
          [
            'Recovery',
            standing.requiresHumanReinstatement ? (
              'Requires admin reinstatement'
            ) : standing.recoveryEligibleAt ? (
              <RecordDate key="recovery" value={standing.recoveryEligibleAt} />
            ) : (
              'No recovery date recorded'
            ),
          ],
        ]}
      />
    </DetailPanel>
  );
}

export function BarberDetailSummary({ detail }: { detail: Detail }) {
  const { profile, discoverability } = detail;
  return (
    <>
      <DetailPanel title="Discoverability">
        <div className="grid gap-3 sm:grid-cols-2">
          <SearchEligibility
            title="Available Now"
            mode={discoverability.availableNow}
          />
          <SearchEligibility
            title="Scheduled"
            mode={discoverability.scheduled}
          />
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Matches depend on the service, customer address and any requested
          time.
        </p>
      </DetailPanel>
      <div className="grid gap-4 xl:grid-cols-2">
        <ConnectSummary connect={detail.connect} />
        <ReliabilitySummary standing={detail.standing} />
      </div>
      <DetailPanel title="Profile">
        <BarberFacts
          rows={[
            ['Reference', profile.reference],
            [
              'Joined (Sydney)',
              <RecordDate key="joined" value={profile.joinedAt} />,
            ],
            [
              'Verification',
              <StatusBadge
                key="verify"
                kind="verification"
                status={profile.verificationStatus}
              />,
            ],
            ['Setup', profile.onboardingComplete ? 'Complete' : 'Incomplete'],
            ['Public service area', profile.publicArea ?? 'Unavailable'],
            [
              'Scheduled radius',
              profile.scheduledRadiusKm === null
                ? 'Unavailable'
                : `${profile.scheduledRadiusKm} km`,
            ],
            ['Experience (years)', profile.yearsExperience ?? 'Unavailable'],
            ['Bio', profile.bio ?? 'Unavailable'],
          ]}
        />
      </DetailPanel>
    </>
  );
}
