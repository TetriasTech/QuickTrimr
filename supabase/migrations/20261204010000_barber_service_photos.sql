-- RULE-BARBER-SERVICE-PHOTO-01. Only the verified Edge upload can write.
begin;

insert into storage.buckets (id, name, public, allowed_mime_types)
values ('barber-service-photos', 'barber-service-photos', false, array['image/jpeg']);

create policy own_barber_service_photo_read on storage.objects
for select to authenticated
using (
  bucket_id = 'barber-service-photos'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create function private.audit_barber_service_photo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.metadata is not distinct from old.metadata then
    return new;
  end if;
  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
    values (split_part(new.name, '/', 1)::uuid, 'barber', 'barber_service.photo_saved',
      'barber_services', split_part(split_part(new.name, '/', 2), '.', 1)::uuid);
  return new;
end;
$$;
revoke all on function private.audit_barber_service_photo()
  from public, anon, authenticated, service_role;
create trigger audit_barber_service_photo_save
after insert or update on storage.objects for each row
when (new.bucket_id = 'barber-service-photos')
execute function private.audit_barber_service_photo();

commit;
