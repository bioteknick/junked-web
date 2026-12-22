-- Conversation bodies stay in owner-isolated rows. Browsing returns summaries.
create function public.junked_search_document(doc jsonb) returns tsvector
language sql immutable set search_path='' as $$
 select to_tsvector('simple',coalesce(doc->>'title','')||' '||coalesce(doc->>'project','')||' '||
 coalesce((select string_agg(value->>'text',' ') from jsonb_array_elements(coalesce(doc->'messages','[]'))),''));
$$;
alter table public.junked_conversations add column search_document tsvector
 generated always as (public.junked_search_document(data)) stored;
create index junked_conversation_search on public.junked_conversations using gin(search_document);
create index junked_conversation_date on public.junked_conversations(owner_id,(data->>'date') desc,id);
create index junked_conversation_title on public.junked_conversations(owner_id,(data->>'title'),id);
create index junked_conversation_source on public.junked_conversations(owner_id,(data->>'provider'),(data->>'account'),(data->>'sourceId'));
create index junked_conversation_project on public.junked_conversations(owner_id,(data->>'project'));

create table public.junked_imports(
 owner_id uuid not null references public.junked_workspaces(owner_id) on delete cascade,
 id text not null check(length(id)=64), info jsonb not null,
 next_batch integer not null default 0, imported bigint not null default 0,
 bytes bigint not null default 0, complete boolean not null default false,
 updated_at timestamptz not null default now(), primary key(owner_id,id)
);
create table public.junked_import_receipts(
 owner_id uuid not null, import_id text not null, sequence integer not null,
 digest text not null, receipt jsonb not null,
 primary key(owner_id,import_id,sequence),
 foreign key(owner_id,import_id) references public.junked_imports(owner_id,id) on delete cascade
);
alter table public.junked_imports enable row level security;
alter table public.junked_import_receipts enable row level security;
create policy own_imports on public.junked_imports for select to authenticated
 using(owner_id=(select auth.uid()) and (select public.junked_session_active()));
create policy own_import_receipts on public.junked_import_receipts for select to authenticated
 using(owner_id=(select auth.uid()) and (select public.junked_session_active()));
revoke all on public.junked_imports,public.junked_import_receipts from anon,authenticated;
grant select on public.junked_imports to authenticated;

create function public.junked_import_begin(import_id text, file_info jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o uuid:=auth.uid(); r public.junked_imports;
begin
 if o is null or not public.junked_session_active() then raise exception 'JUNKED_SESSION' using errcode='42501'; end if;
 if length(import_id)<>64 or jsonb_typeof(file_info)<>'object' then raise exception 'Invalid import'; end if;
 insert into public.junked_workspaces(owner_id) values(o) on conflict do nothing;
 insert into public.junked_imports(owner_id,id,info) values(o,import_id,file_info) on conflict do nothing;
 select * into r from public.junked_imports where owner_id=o and id=import_id;
 -- File names may change; the cryptographic fingerprint and interpretation may not.
 if (r.info-'name') is distinct from (file_info-'name') then raise exception 'Import fingerprint mismatch'; end if;
 return to_jsonb(r)-'owner_id'-'info';
end;
$$;

create function public.junked_import_batch(import_id text, batch_sequence integer, batch_rows jsonb, read_bytes bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o uuid:=auth.uid(); r public.junked_imports; prior public.junked_import_receipts;
 item jsonb; existing_id text; fingerprint text:=md5(batch_rows::text); result jsonb;
begin
 if o is null or not public.junked_session_active() then raise exception 'JUNKED_SESSION' using errcode='42501'; end if;
 if batch_sequence is null or batch_sequence<0 or read_bytes is null or read_bytes<0
  or jsonb_typeof(batch_rows) is distinct from 'array' or jsonb_array_length(batch_rows) not between 1 and 50
  or octet_length(batch_rows::text)>70000000 then raise exception 'Invalid import batch'; end if;
 select * into r from public.junked_imports where owner_id=o and id=import_id for update;
 if not found then raise exception 'Import not found'; end if;
 select * into prior from public.junked_import_receipts receipts where receipts.owner_id=o and receipts.import_id=junked_import_batch.import_id and receipts.sequence=batch_sequence;
 if found then
  if prior.digest<>fingerprint then raise exception 'Import batch content mismatch'; end if;
  return prior.receipt;
 end if;
 if r.complete or batch_sequence<>r.next_batch then raise exception 'Import checkpoint mismatch'; end if;
 for item in select value from jsonb_array_elements(batch_rows) loop
  if jsonb_typeof(item)<>'object' or length(item->>'id') is null or length(item->>'id') not between 1 and 200
   or jsonb_typeof(item->'messages') is distinct from 'array'
   or (item->>'provider') is distinct from (r.info->>'provider')
   or (item->>'account') is distinct from (r.info->>'account')
   or nullif(item->>'sourceId','') is null then raise exception 'Invalid conversation'; end if;
  -- Preserve IDs from earlier releases so saved source references remain valid.
  select id into existing_id from public.junked_conversations where owner_id=o
   and data->>'provider'=item->>'provider' and data->>'account'=item->>'account'
   and data->>'sourceId'=item->>'sourceId' and (data-'id')=(item-'id') order by id limit 1;
  if existing_id is not null then item=jsonb_set(item,'{id}',to_jsonb(existing_id)); end if;
  insert into public.junked_conversations(owner_id,id,data) values(o,item->>'id',item)
   on conflict(owner_id,id) do nothing;
  if exists(select 1 from public.junked_conversations where owner_id=o and id=item->>'id' and data is distinct from item) then
   raise exception 'Conversation snapshot mismatch';
  end if;
 end loop;
 result=jsonb_build_object('next_batch',r.next_batch+1,'imported',r.imported+jsonb_array_length(batch_rows),'bytes',read_bytes,'complete',false);
 insert into public.junked_import_receipts values(o,import_id,batch_sequence,fingerprint,result);
 update public.junked_imports set next_batch=r.next_batch+1,imported=r.imported+jsonb_array_length(batch_rows),bytes=read_bytes,updated_at=now()
  where owner_id=o and id=import_id;
 return result;
end;
$$;

create function public.junked_import_finish(import_id text, batch_count integer) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.junked_session_active() then raise exception 'JUNKED_SESSION' using errcode='42501'; end if;
 update public.junked_imports set complete=true,updated_at=now()
  where owner_id=auth.uid() and id=import_id and next_batch=batch_count;
 if not found then raise exception 'Import checkpoint mismatch'; end if;
 return true;
end;
$$;

-- SECURITY INVOKER: RLS remains the final boundary for every query.
create function public.junked_conversation_page(filters jsonb default '{}', page_offset integer default 0)
returns jsonb language sql stable set search_path='' as $$
 with matched as not materialized (
  select id,data from public.junked_conversations where owner_id=auth.uid()
   and (coalesce(filters->>'provider','All sources')='All sources' or data->>'provider'=filters->>'provider')
   and (coalesce(filters->>'account','All accounts')='All accounts' or data->>'account'=filters->>'account')
   and (coalesce(filters->>'project','All projects')='All projects' or data->>'project'=filters->>'project')
   and (coalesce(filters->>'from','')='' or (data->>'date'<>'Unknown' and data->>'date'>=filters->>'from'))
   and (coalesce(filters->>'to','')='' or (data->>'date'<>'Unknown' and data->>'date'<=filters->>'to'))
   and (coalesce(filters->>'query','')='' or search_document @@ websearch_to_tsquery('simple',filters->>'query'))
 ), page as (
  select id,data from matched order by
   case when coalesce(filters->>'sort','newest') in ('newest','oldest') and data->>'date'='Unknown' then 1 else 0 end,
   case when filters->>'sort'='title' then data->>'title' end asc,
   case when filters->>'sort'='messages' then jsonb_array_length(data->'messages') end desc,
   case when filters->>'sort'='oldest' then data->>'date' end asc,
   case when coalesce(filters->>'sort','newest')='newest' then data->>'date' end desc,id
   offset greatest(0,page_offset) limit 25
 ) select jsonb_build_object('total',(select count(*) from public.junked_conversations where owner_id=auth.uid()),
 'count',(select count(*) from matched),'rows',coalesce((select jsonb_agg(jsonb_build_object(
  'id',id,'sourceId',data->>'sourceId','title',data->>'title','provider',data->>'provider','account',data->>'account',
  'project',data->>'project','date',data->>'date','messageCount',jsonb_array_length(data->'messages'),
  'excerpt',left(data->'messages'->0->>'text',220))) from page),'[]'));
$$;

create function public.junked_conversation_messages(conversation_id text, message_offset integer default 0) returns jsonb
language sql stable set search_path='' as $$
 select (data-'messages')||jsonb_build_object('messageCount',jsonb_array_length(data->'messages'),
 'messages',coalesce((select jsonb_agg(value) from jsonb_array_elements(data->'messages') with ordinality
  where ordinality>greatest(0,message_offset) and ordinality<=greatest(0,message_offset)+50),'[]'))
 from public.junked_conversations where owner_id=auth.uid() and id=conversation_id;
$$;

create function public.junked_conversation_facets() returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('sources',coalesce((select jsonb_agg(s) from
  (select data->>'provider' as provider,data->>'account' as account,count(*) as count
   from public.junked_conversations where owner_id=auth.uid() group by 1,2 order by 1,2) s),'[]'),
  'projects',coalesce((select jsonb_agg(p) from (select distinct data->>'project' as p from public.junked_conversations where owner_id=auth.uid() order by 1) q),'[]'));
$$;

revoke all on function public.junked_import_begin(text,jsonb),public.junked_import_batch(text,integer,jsonb,bigint),public.junked_import_finish(text,integer),
 public.junked_conversation_page(jsonb,integer),public.junked_conversation_messages(text,integer),public.junked_conversation_facets() from public,anon,authenticated;
grant execute on function public.junked_import_begin(text,jsonb),public.junked_import_batch(text,integer,jsonb,bigint),public.junked_import_finish(text,integer),
 public.junked_conversation_page(jsonb,integer),public.junked_conversation_messages(text,integer),public.junked_conversation_facets() to authenticated;
