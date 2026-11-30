import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { sqlValue as q } from '../db/core-fixtures.mjs';
import { withIsolatedSchema } from '../db/isolated-schema.mjs';

await withIsolatedSchema(({ query, replay, files }) => {
  const migration = '20261130020000_barber_reliability.sql';
  const index = files.indexOf(migration);
  assert.ok(index > 0);
  replay(files.slice(0, index));
  const normal = q(randomUUID());
  const suspended = q(randomUUID());
  const ids = `id in (${normal}, ${suspended})`;
  const ask = (sql) => query(sql).stdout.trim();
  query(`
    insert into auth.users(id,email) values
      (${normal},'legacy-normal@example.invalid'),(${suspended},'legacy-suspended@example.invalid');
    insert into public.profiles(id,role,verification_status)
      select id,'barber','verified' from auth.users where ${ids};
    insert into public.barber_profiles(id) select id from public.profiles where ${ids};
    insert into public.barber_reliability_state(id,level) values (${suspended},'suspended');
    insert into public.barber_reliability_events(barber_id,created_at,cancellation_offence)
      select id,statement_timestamp()-n*interval '1 minute',true
      from public.barber_profiles cross join generate_series(1,3) n where ${ids};
  `);
  const oldHistory = ask(`select jsonb_agg(to_jsonb(e) order by e.id)
    from public.barber_reliability_events e`);
  replay([migration]);
  const upgraded = ask(`select jsonb_agg(to_jsonb(e) - array[
    'policy','corrected_event_id','admin_level','actor_id','reason','previous_level',
    'resulting_level','possible_cooldown_until'] order by e.id)
    from public.barber_reliability_events e`);
  assert.equal(
    upgraded,
    oldHistory,
    'Pre-engine history remains byte-for-byte equivalent.',
  );
  assert.equal(
    ask(`select level from public.barber_reliability_state where id=${normal}`),
    'restricted',
  );
  assert.equal(
    ask(`select cooldown_until = (
      select max(created_at) from public.barber_reliability_events where barber_id=${normal}
    ) + (private.reliability_config()->>'cooldownMinutes')::integer * interval '1 minute'
    from public.barber_reliability_state where id=${normal}`),
    't',
  );
  assert.equal(
    ask(
      `select level from private.reliability_at(${suspended},clock_timestamp()+interval '40 days')`,
    ),
    'suspended',
  );
  assert.equal(
    ask(
      `select count(*) from public.audit_logs where action='reliability.initialized'`,
    ),
    '1',
  );
  console.log(
    'PASS legacy projection backfill preserves immutable events, cooldown anchor, suspension and change audit.',
  );
});
