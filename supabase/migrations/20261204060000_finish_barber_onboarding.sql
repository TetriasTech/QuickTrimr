-- RULE-ONBOARD-03. Record completion once, using persisted server-owned facts.
begin;

create function private.barber_onboarding_state(p_barber_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'profileReady', exists (
      select from public.barber_profiles b
      where b.id = p.id and nullif(btrim(b.display_name), '') is not null
        and b.bio is not null and b.years_experience is not null
        and b.service_area is not null and b.public_area_id is not null
        and b.service_radius_km is not null
    ),
    'servicesReady', exists (
      select from public.barber_services s
      join public.service_categories c on c.id = s.service_category_id
      where s.barber_id = p.id and s.archived_at is null and c.archived_at is null
    ),
    'stripeReady', exists (
      select from private.connect_eligible_barbers e where e.barber_id = p.id
    ),
    'onboardingComplete', p.onboarding_completed_at is not null
  ) from public.profiles p where p.id = p_barber_id and p.role = 'barber';
$$;

create function private.require_barber_onboarding() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null or auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or not exists (select from public.profiles where id = caller and role = 'barber')
  then raise insufficient_privilege using message = 'barber_onboarding_forbidden'; end if;
  return caller;
end
$$;

create function public.read_barber_onboarding() returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.barber_onboarding_state(private.require_barber_onboarding());
$$;

create function public.finish_barber_onboarding() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := private.require_barber_onboarding();
  progress jsonb;
begin
  perform 1 from public.profiles where id = caller for update;
  progress := private.barber_onboarding_state(caller);
  if progress @> '{"onboardingComplete":false,"profileReady":true,"servicesReady":true,"stripeReady":true}'::jsonb then
    update public.profiles set onboarding_completed_at = now(), updated_at = now()
      where id = caller;
    insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
    values (caller, 'barber', 'barber.onboarding_completed', 'profile', caller);
    return progress || '{"onboardingComplete":true}'::jsonb;
  end if;
  return progress;
end
$$;

revoke all on function private.barber_onboarding_state(uuid), private.require_barber_onboarding(),
  public.read_barber_onboarding(), public.finish_barber_onboarding()
  from public, anon, authenticated, service_role;
grant execute on function public.read_barber_onboarding(), public.finish_barber_onboarding()
  to authenticated;

commit;
