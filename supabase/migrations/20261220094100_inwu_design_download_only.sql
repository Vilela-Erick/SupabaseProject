-- Authenticated downloads use the user's JWT. Do not grant the SELECT
-- operation used to mint signed URLs with a client-selected expiry.
alter policy inwu_designs_read_validated on storage.objects
using (
  bucket_id = 'inwu-project-designs'
  and storage.allow_only_operation('storage.object.get_authenticated')
  and exists (
    select 1 from public.project_designs d
    where d.object_path = name and d.owner_id = (select auth.uid())
      and d.upload_state = 'ready'
  )
);
