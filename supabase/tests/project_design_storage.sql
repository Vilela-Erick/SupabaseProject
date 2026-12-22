-- Database-level state machine, lease fencing and recovery. Runs with rollback.
begin;
insert into auth.users(id,is_anonymous) values
 ('14000000-0000-4000-8000-000000000001',true),
 ('14000000-0000-4000-8000-000000000002',true);
insert into public.projects(id,owner_id,title,planning_state) values
 ('34000000-0000-4000-8000-000000000001','14000000-0000-4000-8000-000000000001','Storage SQL','draft');

do $$
declare
  owner constant uuid := '14000000-0000-4000-8000-000000000001';
  foreign_owner constant uuid := '14000000-0000-4000-8000-000000000002';
  project constant uuid := '34000000-0000-4000-8000-000000000001';
  request_id constant uuid := '44000000-0000-4000-8000-000000000001';
  design jsonb; claimed jsonb; recovered jsonb;
  design_id uuid; token uuid; revision bigint;
begin
  assert exists(select 1 from storage.buckets where id='inwu-project-designs' and not public and file_size_limit=5242880);
  assert not has_function_privilege('authenticated','public.reserve_project_design(uuid,uuid,uuid,text,text,bigint,text)','execute');
  assert has_function_privilege('service_role','public.reserve_project_design(uuid,uuid,uuid,text,text,bigint,text)','execute');
  assert not has_function_privilege('anon','public.finish_project_design(uuid,uuid,uuid,uuid,text)','execute');
  design := public.reserve_project_design(owner,project,request_id,'screen.png','image/png',100,repeat('a',64));
  design_id := (design->>'id')::uuid;
  assert design = public.reserve_project_design(owner,project,request_id,'screen.png','image/png',100,repeat('a',64));
  assert (select p.revision from public.projects p where id=project)=2;
  begin
    perform public.claim_project_design(foreign_owner,project,design_id,'upload');
    raise exception 'foreign claim accepted';
  exception when sqlstate 'IW404' then null; end;
  claimed := public.claim_project_design(owner,project,design_id,'upload');
  token := (claimed->>'lease_token')::uuid;
  begin
    perform public.claim_project_design(owner,project,design_id,'delete');
    raise exception 'concurrent operation accepted';
  exception when sqlstate 'IW409' then null; end;
  begin
    perform public.finish_project_design(owner,project,design_id,token,'ready');
    raise exception 'confirmed without object';
  exception when sqlstate 'IW409' then null; end;
  begin
    perform public.begin_project_discard(owner,project,2);
    raise exception 'discard accepted during upload';
  exception when sqlstate 'IW409' then null; end;

  -- Simulate elapsed time without sleeping or exposing a production test API.
  update public.project_designs set lease_until=clock_timestamp()-interval '1 minute',
    reservation_expires_at=clock_timestamp()-interval '1 second' where id=design_id;
  recovered := public.claim_project_design(owner,project,design_id,'reconcile');
  assert (recovered->>'lease_token')::uuid <> token;
  assert (recovered->>'purge_after')::timestamptz > clock_timestamp();
  begin
    perform public.finish_project_design(owner,project,design_id,token,'deleted');
    raise exception 'stale lease accepted';
  exception when sqlstate 'IW409' then null; end;
  begin
    perform public.finish_project_design(owner,project,design_id,(recovered->>'lease_token')::uuid,'deleted');
    raise exception 'quarantine bypassed';
  exception when sqlstate 'IW409' then null; end;
  perform public.finish_project_design(owner,project,design_id,(recovered->>'lease_token')::uuid,'retry');
  update public.project_designs set purge_after=clock_timestamp()-interval '1 second' where id=design_id;
  recovered := public.claim_project_design(owner,project,design_id,'reconcile');
  design := public.finish_project_design(owner,project,design_id,(recovered->>'lease_token')::uuid,'deleted');
  assert design->>'upload_state'='deleted';
  assert (select p.revision from public.projects p where id=project)=3;
  assert (public.reserve_project_design(owner,project,request_id,'screen.png','image/png',100,repeat('a',64))->>'upload_state')='deleted';
  perform public.begin_project_discard(owner,project,3);
  begin
    perform public.reserve_project_design(owner,project,gen_random_uuid(),'new.png','image/png',100,repeat('a',64));
    raise exception 'reservation accepted during discard';
  exception when sqlstate 'IW409' then null; end;
  assert (public.begin_project_discard(owner,project,3)->>'revision')='4';
  assert (public.finish_project_discard(owner,project)->>'deleted')='true';
  assert not exists(select 1 from public.projects where id=project);
end;
$$;
rollback;
