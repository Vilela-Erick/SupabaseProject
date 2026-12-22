-- Keep draft deletion resumable even after many replace/delete cycles. A
-- confirmed tombstone with no lease and no Storage row requires no further I/O.
create or replace function public.begin_project_discard(p_owner uuid,p_project uuid,p_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects; pending_count bigint; pending jsonb;
begin
  p := inwu_private.storage_draft(p_owner,p_project);
  if p_revision is null or (p.revision <> p_revision and p.discard_revision is distinct from p_revision) then
    raise sqlstate 'IW409' using message = 'Revision conflict',
      detail = jsonb_build_object('reason','revision_conflict','current_revision',p.revision)::text;
  end if;
  if exists(select 1 from public.project_designs where project_id=p_project and lease_until > clock_timestamp()) then
    raise sqlstate 'IW409' using message = 'Design operation in progress';
  end if;
  if p.discard_revision is null then
    update public.projects set discard_revision=p_revision where id=p_project returning * into p;
  end if;
  with outstanding as (
    select d.* from public.project_designs d where d.project_id=p_project and (
      d.upload_state <> 'deleted' or d.lease_token is not null or d.purge_after > clock_timestamp()
      or exists(select 1 from storage.objects o where o.bucket_id='inwu-project-designs' and o.name=d.object_path)
    )
  )
  select (select count(*) from outstanding),
    coalesce((select jsonb_agg(to_jsonb(next_design) order by next_design.id)
      from (select * from outstanding order by id limit 5) next_design),'[]'::jsonb)
  into pending_count,pending;
  return jsonb_build_object('revision',p.revision,'remaining',pending_count,'designs',pending);
end;
$$;
