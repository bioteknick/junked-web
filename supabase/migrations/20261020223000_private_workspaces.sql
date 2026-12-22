-- Owner-isolated storage. No seed records or provider credentials.
create table public.junked_workspaces (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 revision bigint not null default 0 check (revision >= 0),
 last_mutation_id uuid,
 updated_at timestamptz not null default now()
);
create table public.junked_conversations (
 owner_id uuid not null references public.junked_workspaces(owner_id) on delete cascade,
 id text not null check (length(id) between 1 and 200),
 data jsonb not null check (jsonb_typeof(data) = 'object' and data->>'id' = id),
 primary key (owner_id,id)
);
create table public.junked_cleanups (like public.junked_conversations including all);
alter table public.junked_cleanups add foreign key (owner_id) references public.junked_workspaces(owner_id) on delete cascade;
create table public.junked_documents (like public.junked_conversations including all);
alter table public.junked_documents add foreign key (owner_id) references public.junked_workspaces(owner_id) on delete cascade;

-- Recheck the server session so a signed-out token cannot keep reading the workspace.
create function public.junked_session_active() returns boolean
language sql stable security definer set search_path = '' as $$
 select exists (select 1 from auth.sessions
  where id = nullif(auth.jwt()->>'session_id','')::uuid and user_id = auth.uid());
$$;
revoke all on function public.junked_session_active() from public,anon,authenticated;
grant execute on function public.junked_session_active() to authenticated;
alter table public.junked_workspaces enable row level security;
alter table public.junked_conversations enable row level security;
alter table public.junked_cleanups enable row level security;
alter table public.junked_documents enable row level security;
create policy own_workspace on public.junked_workspaces for select to authenticated
 using (owner_id=(select auth.uid()) and (select public.junked_session_active()));
create policy own_conversations on public.junked_conversations for select to authenticated
 using (owner_id=(select auth.uid()) and (select public.junked_session_active()));
create policy own_cleanups on public.junked_cleanups for select to authenticated
 using (owner_id=(select auth.uid()) and (select public.junked_session_active()));
create policy own_documents on public.junked_documents for select to authenticated
 using (owner_id=(select auth.uid()) and (select public.junked_session_active()));
revoke all on public.junked_workspaces,public.junked_conversations,public.junked_cleanups,public.junked_documents from anon,authenticated;
grant select on public.junked_workspaces,public.junked_conversations,public.junked_cleanups,public.junked_documents to authenticated;

-- Write authority is restricted to this RPC. Owner identity always comes from Auth.
create function public.junked_save(expected_revision bigint, mutation_id uuid, changes jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
 current_owner uuid := auth.uid();
 current_revision bigint;
 previous_mutation uuid;
 item jsonb;
 collection text;
begin
 if current_owner is null or not public.junked_session_active() then
  raise exception 'JUNKED_SESSION' using errcode='42501';
 end if;
 if expected_revision is null or expected_revision < 0 or mutation_id is null
  or changes is null or jsonb_typeof(changes) <> 'object' then
  raise exception 'Invalid workspace save' using errcode='22023';
 end if;
 foreach collection in array array['conversations','jobs','outputs'] loop
  if not (changes ? collection) or jsonb_typeof(changes->collection) <> 'array' then
   raise exception 'Invalid collection' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(changes->collection) loop
   if jsonb_typeof(item) <> 'object' or not (item ? 'id') or jsonb_typeof(item->'id') <> 'string'
    or length(item->>'id') not between 1 and 200 then
    raise exception 'Invalid document' using errcode='22023';
   end if;
   if collection='conversations' and (not(item ? 'messages') or jsonb_typeof(item->'messages') <> 'array') then
    raise exception 'Invalid conversation' using errcode='22023';
   end if;
   if collection in ('jobs','outputs') and (not(item ? 'records') or jsonb_typeof(item->'records') <> 'array') then
    raise exception 'Invalid derived record' using errcode='22023';
   end if;
  end loop;
 end loop;
 insert into public.junked_workspaces(owner_id) values(current_owner) on conflict do nothing;
 select revision,last_mutation_id into current_revision,previous_mutation from public.junked_workspaces
  where owner_id=current_owner for update;
 if previous_mutation=mutation_id then return current_revision; end if;
 if current_revision<>expected_revision then raise exception 'JUNKED_CONFLICT' using errcode='P0001'; end if;
 insert into public.junked_conversations(owner_id,id,data)
  select current_owner,value->>'id',value from jsonb_array_elements(changes->'conversations')
  on conflict(owner_id,id) do update set data=excluded.data;
 insert into public.junked_cleanups(owner_id,id,data)
  select current_owner,value->>'id',value from jsonb_array_elements(changes->'jobs')
  on conflict(owner_id,id) do update set data=excluded.data;
 insert into public.junked_documents(owner_id,id,data)
  select current_owner,value->>'id',value from jsonb_array_elements(changes->'outputs')
  on conflict(owner_id,id) do update set data=excluded.data;
 update public.junked_workspaces set revision=current_revision+1,last_mutation_id=mutation_id,updated_at=now()
  where owner_id=current_owner;
 return current_revision+1;
end;
$$;
revoke all on function public.junked_save(bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.junked_save(bigint,uuid,jsonb) to authenticated;
