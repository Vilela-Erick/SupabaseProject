#!/usr/bin/env bash
# Real independent PostgreSQL sessions against the local Supabase container.
set -euo pipefail

container=supabase_db_inwu
owner_id=12000000-0000-4000-8000-000000000001
project_id=32000000-0000-4000-8000-000000000001

test "$(docker inspect -f '{{.Name}}' "$container")" = "/$container"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT

local_psql() {
  if (( $# )); then
    docker exec "$container" psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
  else
    docker exec -i "$container" psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1
  fi
}

local_psql <<'SQL'
begin;
insert into auth.users (id) values ('12000000-0000-4000-8000-000000000001');
insert into public.projects (id, owner_id, title, planning_state)
values ('32000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001', 'Prueba concurrencia', 'draft');
insert into public.project_designs (project_id, owner_id, position, original_name, content_type, byte_size, sha256)
select '32000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001',
       position, 'fixture.png', 'image/png', 100, repeat('a', 64)
from generate_series(0, 3) position;
commit;
SQL

cleanup() {
  # Test metadata only: this script never uploads files to Storage.
  # On an early assertion failure, let both fixture transactions finish first.
  wait || true
  local_psql <<'SQL'
begin;
delete from public.project_designs where project_id = '32000000-0000-4000-8000-000000000001';
delete from auth.users where id = '12000000-0000-4000-8000-000000000001';
commit;
SQL
  rm -rf -- "$scratch"
}
trap cleanup EXIT

wait_for_sleep() {
  local application_name="$1"
  local attempt
  for attempt in {1..20}; do
    if test "$(local_psql -c "select count(*) from pg_stat_activity where application_name = '$application_name' and wait_event = 'PgSleep'")" = 1; then
      return
    fi
    sleep 0.15
  done
  echo "No se observó una transacción concurrente activa."
  return 1
}

reserve_slot() {
  docker exec -i -e "PGAPPNAME=$1" "$container" psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
do $$
begin
  insert into public.project_designs (project_id, owner_id, position, original_name, content_type, byte_size, sha256)
  values ('32000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001',
          4, 'concurrent.png', 'image/png', 100, repeat('b', 64));
  perform pg_sleep(3);
  raise notice 'RESERVATION_ACCEPTED';
exception when unique_violation then
  raise notice 'RESERVATION_CONFLICT';
end;
$$;
SQL
}

reserve_slot inwu_slot_first >"$scratch/slot-first" 2>&1 &
first=$!
wait_for_sleep inwu_slot_first
reserve_slot inwu_slot_second >"$scratch/slot-second" 2>&1 &
second=$!
wait "$first"
wait "$second"
test "$(cat "$scratch/slot-first" "$scratch/slot-second" | grep -c RESERVATION_ACCEPTED)" = 1
test "$(cat "$scratch/slot-first" "$scratch/slot-second" | grep -c RESERVATION_CONFLICT)" = 1
test "$(local_psql -c "select count(*) from public.project_designs where project_id='$project_id' and upload_state <> 'deleted'")" = 5
echo "PASS: dos reservas concurrentes para el último hueco; solo una aceptada."

update_revision() {
  docker exec -i -e "PGAPPNAME=$1" "$container" psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare
  changed integer;
begin
  update public.projects set title = 'Edición concurrente'
    where id = '32000000-0000-4000-8000-000000000001' and revision = 1;
  get diagnostics changed = row_count;
  if changed = 1 then
    perform pg_sleep(3);
    raise notice 'REVISION_ACCEPTED';
  else
    raise notice 'REVISION_CONFLICT';
  end if;
end;
$$;
SQL
}

update_revision inwu_revision_first >"$scratch/revision-first" 2>&1 &
first=$!
wait_for_sleep inwu_revision_first
update_revision inwu_revision_second >"$scratch/revision-second" 2>&1 &
second=$!
wait "$first"
wait "$second"
test "$(cat "$scratch/revision-first" "$scratch/revision-second" | grep -c REVISION_ACCEPTED)" = 1
test "$(cat "$scratch/revision-first" "$scratch/revision-second" | grep -c REVISION_CONFLICT)" = 1
test "$(local_psql -c "select revision from public.projects where id='$project_id' and owner_id='$owner_id'")" = 2
echo "PASS: dos escrituras concurrentes con revisión 1; una aceptada y una rechazada."
