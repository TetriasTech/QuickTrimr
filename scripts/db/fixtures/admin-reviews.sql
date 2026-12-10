begin;

insert into public.client_profiles(id) values (:'client'), (:'other_client') on conflict do nothing;
insert into public.barber_profiles(id,display_name,bio,years_experience)
  values (:'barber','Synthetic Review Barber','Local QA profile',4),
    (:'second_barber','Synthetic Review Directory Barber','Local QA profile',4) on conflict do nothing;
update public.profiles set verification_status='verified',onboarding_completed_at=now() where id=:'barber';
insert into public.public_areas(id,code,label,vintage,source_url,attribution,archive_sha256,boundary)
  values ('review:' || :'barber', 'review:' || :'barber', 'Synthetic Review Area', 2021,
    'https://example.invalid/synthetic', 'Synthetic', repeat('a',64),
    'SRID=4326;MULTIPOLYGON(((150 -34,152 -34,152 -33,150 -33,150 -34)))');
update public.barber_profiles set public_area_id='review:' || :'barber' where id=:'barber';
insert into private.stripe_connect_accounts
  (barber_id,platform_account_id,stripe_account_id,account_status,charges_enabled,payouts_enabled)
  values (:'barber','acct_ReviewFixturePlatform','acct_ReviewFixture'||replace(:'barber','-',''),'verified',true,true);

create temp table qa_moderation_reviews(
  label text,client_id uuid,barber_id uuid,rating numeric,visible boolean,
  request_id uuid default gen_random_uuid(),booking_id uuid default gen_random_uuid(),
  review_id uuid default gen_random_uuid()
) on commit drop;
insert into qa_moderation_reviews(label,client_id,barber_id,rating,visible) values
  ('Low', :'client', :'barber',1,true), ('High', :'other_client', :'barber',5,true),
  ('Returned', :'other_client', :'barber',3.5,false), ('Legacy', :'client', :'barber',null,true);
insert into qa_moderation_reviews(label,client_id,barber_id,rating,visible)
  select 'Directory ' || n, :'client'::uuid, :'second_barber'::uuid, 4.5, true from generate_series(1,22) n;

insert into public.booking_requests(id,client_id,barber_id,booking_type,status,expires_at)
select request_id,client_id,barber_id,'available_now','accepted',now()-interval '1 hour' from qa_moderation_reviews;
insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,
  service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
select booking_id,request_id,client_id,barber_id,'available_now','completed',4500,20,4500,900,3600 from qa_moderation_reviews;
insert into public.booking_status_history(booking_id,to_status,reason)
select booking_id,'completed','RULE-COMPLETE-06' from qa_moderation_reviews;
insert into public.reviews(id,booking_id,barber_id,rating,text,visible,created_at)
select review_id,booking_id,case when rating is not null then barber_id end,rating,
  case when rating is not null then 'Synthetic moderation example ' || label end,visible,now()
from qa_moderation_reviews;
insert into private.review_media(review_id,display_name,photo_ids)
select review_id,'Synthetic S.',array[gen_random_uuid()] from qa_moderation_reviews where label='Low';
do $$ begin
  perform private.refresh_barber_review_rating(barber_id)
  from (select distinct barber_id from qa_moderation_reviews) as distinct_barbers;
end $$;

select jsonb_object_agg(label,jsonb_build_object('id',review_id,'bookingId',booking_id))
  from qa_moderation_reviews where label in ('Low','High','Returned','Legacy');
commit;
