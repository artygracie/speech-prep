-- Durable rehearsal processing. Apply before deploying the new worker.
alter table public.sessions add column if not exists practice_context jsonb;
alter table public.sessions add column if not exists audio_analysis jsonb;
alter table public.ai_reports add column if not exists rehearsal jsonb;

create table public.session_processing_jobs (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  stage text not null default 'transcription' check (stage in ('transcription','coaching')),
  status text not null default 'queued' check (status in ('queued','running','retry_wait','complete','failed')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  available_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  last_error_code text,
  analysis jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  transcription_started_at timestamptz,
  metrics_ready_at timestamptz,
  coaching_started_at timestamptz,
  completed_at timestamptz,
  check ((status = 'running') = (lease_token is not null and lease_expires_at is not null))
);
create index session_processing_jobs_due on public.session_processing_jobs(available_at)
  where status in ('queued','retry_wait','running');
alter table public.session_processing_jobs enable row level security;
revoke all on public.session_processing_jobs from anon, authenticated;
grant select on public.session_processing_jobs to authenticated;
grant all on public.session_processing_jobs to service_role;
create policy processing_jobs_read_own on public.session_processing_jobs
  for select to authenticated using ((select auth.uid()) = user_id);
-- Generated analysis is server-owned, even if earlier policies permitted writes.
revoke insert, update, delete on public.transcripts, public.section_metrics, public.ai_reports from anon, authenticated;

-- Owners may abandon a recording, but cannot rewrite pipeline inputs after upload.
create function public.guard_session_processing_inputs() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('service_role','postgres') then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'recording' or new.audio_path is not null or new.audio_analysis is not null
       or new.debited_at is not null
       or not exists (select 1 from public.speeches s join public.script_versions v on v.speech_id=s.id
          where s.id=new.speech_id and v.id=new.script_version_id and v.v=s.current_version and s.user_id=new.user_id) then
      raise exception 'Invalid recording inputs' using errcode='42501';
    end if;
    if new.practice_context is not null then
      if jsonb_typeof(new.practice_context) is distinct from 'object'
         or new.practice_context->>'version' is distinct from '1'
         or coalesce(new.practice_context->>'goal','') not in ('delivery','memory','pace','fillers','pause','vocal-variety')
         or jsonb_typeof(new.practice_context->'sectionIds') is distinct from 'array'
         or jsonb_array_length(new.practice_context->'sectionIds')>100
         or (select count(*)<>count(distinct value) from jsonb_array_elements_text(new.practice_context->'sectionIds'))
         or exists(select 1 from jsonb_array_elements_text(new.practice_context->'sectionIds') i
             where not exists(select 1 from public.sections sec where sec.id::text=i.value and sec.script_version_id=new.script_version_id)) then
        raise exception 'Invalid practice scope' using errcode='22023';
      end if;
      if new.practice_context->>'sourceSessionId' is not null and not exists(
         select 1 from public.sessions source where source.id::text=new.practice_context->>'sourceSessionId'
         and source.user_id=new.user_id and source.speech_id=new.speech_id and source.script_version_id=new.script_version_id) then
        raise exception 'Invalid source rehearsal' using errcode='22023';
      end if;
    end if;
  elsif not (old.status='recording' and new.status='failed'
    and (to_jsonb(new)-'status'-'updated_at')=(to_jsonb(old)-'status'-'updated_at')) then
    raise exception 'Session processing inputs are immutable' using errcode='42501';
  end if;
  return new;
end $$;
create trigger sessions_guard_processing before insert or update on public.sessions
  for each row execute function public.guard_session_processing_inputs();

create function public.finalize_rehearsal(
 p_session_id uuid, p_user_id uuid, p_audio_path text, p_audio_mime text,
 p_audio_bytes bigint, p_duration_ms integer, p_tags jsonb, p_audio_analysis jsonb default null
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare s public.sessions;
begin
 select * into s from public.sessions where id=p_session_id and user_id=p_user_id for update;
 if not found then raise exception 'Session not found' using errcode='P0002'; end if;
 if p_audio_path is null or p_audio_mime is null or p_audio_bytes is null or p_duration_ms is null or p_tags is null
    or p_audio_path !~ ('^'||p_user_id::text||'/'||p_session_id::text||'\.(webm|m4a|ogg|wav|mp3)$')
    or p_audio_mime not in ('audio/webm','audio/mp4','audio/ogg','audio/wav','audio/x-wav','audio/mpeg')
    or p_audio_bytes not between 1 and 104857600 or p_duration_ms not between 1 and 3600000
    or jsonb_typeof(p_tags) <> 'array' or jsonb_array_length(p_tags)>1000
    or octet_length(coalesce(p_audio_analysis::text,''))>100000 then
   raise exception 'Invalid recording metadata' using errcode='22023';
 end if;
 if not exists (select 1 from storage.objects where bucket_id='recordings' and name=p_audio_path
     and (metadata->>'size')::bigint=p_audio_bytes) then
   raise exception 'Recording upload not found' using errcode='P0002';
 end if;
 if s.status <> 'recording' then
   if s.audio_path=p_audio_path and s.audio_mime=p_audio_mime and s.audio_bytes=p_audio_bytes
      and s.duration_ms=p_duration_ms then return s.speech_id; end if;
   raise exception 'Recording already finalized' using errcode='22023';
 end if;
 update public.sessions set audio_path=p_audio_path,audio_mime=p_audio_mime,audio_bytes=p_audio_bytes,
   duration_ms=p_duration_ms,tags=p_tags,audio_analysis=p_audio_analysis,status='uploaded' where id=s.id;
 insert into public.session_processing_jobs(session_id,user_id) values(s.id,s.user_id);
 return s.speech_id;
end $$;

-- Retry only a genuinely failed attempt. Active leases and complete jobs are unchanged.
create function public.enqueue_rehearsal(p_session_id uuid,p_user_id uuid,p_retry boolean default false)
returns void language plpgsql security invoker set search_path = '' as $$
declare s public.sessions;
begin
 select * into s from public.sessions where id=p_session_id and user_id=p_user_id for update;
 if not found or s.audio_path is null then raise exception 'Recording not found' using errcode='P0002'; end if;
 if exists(select 1 from public.ai_reports where session_id=s.id) then return; end if;
 insert into public.session_processing_jobs(session_id,user_id) values(s.id,s.user_id)
 on conflict(session_id) do nothing;
 if p_retry then
   update public.session_processing_jobs set status='queued',attempt_count=0,available_at=now(),
     last_error_code=null,updated_at=now() where session_id=s.id and status='failed'
     and coalesce(last_error_code,'') not in ('alignment_too_large','no_speech','invalid_practice_scope','script_missing',
       'invalid_recording_path','recording_size_mismatch','recording_too_large','recording_missing');
 end if;
end $$;

create function public.claim_rehearsal(p_session_id uuid default null)
returns setof public.session_processing_jobs language plpgsql security invoker set search_path = '' as $$
declare j public.session_processing_jobs;
begin
 -- Crashed final attempts become terminal without needing a browser visit.
 update public.session_processing_jobs set status='failed',lease_token=null,lease_expires_at=null,
   last_error_code='retry_exhausted',updated_at=now()
 where status='running' and lease_expires_at < now() and attempt_count>=3;
 select * into j from public.session_processing_jobs
 where (p_session_id is null or session_id=p_session_id) and attempt_count<3
 and ((status in ('queued','retry_wait') and available_at<=now())
   or (status='running' and lease_expires_at<now()))
 order by available_at for update skip locked limit 1;
 if not found then return; end if;
 return query update public.session_processing_jobs set status='running',attempt_count=attempt_count+1,
   lease_token=gen_random_uuid(),lease_expires_at=now()+interval '150 seconds',updated_at=now(),
   transcription_started_at=case when stage='transcription' then coalesce(transcription_started_at,now()) else transcription_started_at end,
   coaching_started_at=case when stage='coaching' then now() else coaching_started_at end
 where session_id=j.session_id returning *;
end $$;

-- All writes are fenced by the claim token. Transcript + metrics become visible together.
create function public.checkpoint_rehearsal(p_session_id uuid,p_lease_token uuid,p_transcript jsonb,p_metrics jsonb,p_analysis jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare j public.session_processing_jobs; m jsonb;
begin
 select * into j from public.session_processing_jobs where session_id=p_session_id for update;
 if not found or j.status<>'running' or j.lease_token is distinct from p_lease_token or j.lease_expires_at<=now() then return false; end if;
 insert into public.transcripts(session_id,user_id,provider,model,text,words,filler_count,pause_count)
 values(j.session_id,j.user_id,'deepgram','nova-3',p_transcript->>'text',p_transcript->'words',
   (p_transcript->>'fillerCount')::integer,(p_transcript->>'pauseCount')::integer)
 on conflict(session_id) do update set text=excluded.text,words=excluded.words,
   filler_count=excluded.filler_count,pause_count=excluded.pause_count;
 delete from public.section_metrics where session_id=j.session_id;
 for m in select value from jsonb_array_elements(p_metrics) loop
   insert into public.section_metrics(session_id,user_id,section_id,position,actual_seconds,target_seconds,
     delta_seconds,wpm,filler_count,pause_ms_total,word_start_idx,word_end_idx)
   values(j.session_id,j.user_id,(m->>'sectionId')::uuid,(m->>'position')::integer,
     (m->>'actualSeconds')::numeric,(m->>'targetSeconds')::integer,(m->>'deltaSeconds')::numeric,
     (m->>'wpm')::numeric,(m->>'fillerCount')::integer,(m->>'pauseMsTotal')::integer,
     (m->>'wordStartIdx')::integer,(m->>'wordEndIdx')::integer);
 end loop;
 update public.sessions set status='transcribed' where id=j.session_id;
 update public.session_processing_jobs set stage='coaching',analysis=p_analysis,metrics_ready_at=now(),
   coaching_started_at=now(),attempt_count=1,updated_at=now() where session_id=j.session_id;
 return true;
end $$;

create function public.complete_rehearsal(p_session_id uuid,p_lease_token uuid,p_feedback jsonb,p_model text,p_input_tokens integer,p_output_tokens integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare j public.session_processing_jobs; s public.sessions;
begin
 select * into j from public.session_processing_jobs where session_id=p_session_id for update;
 if not found or j.status<>'running' or j.stage<>'coaching' or j.analysis is null
   or j.lease_token is distinct from p_lease_token or j.lease_expires_at<=now() then return false; end if;
 select * into s from public.sessions where id=j.session_id for update;
 insert into public.ai_reports(session_id,user_id,headline,summary,model,provider,prompt_version,input_tokens,output_tokens,rehearsal)
 values(s.id,s.user_id,p_feedback->>'verdict',p_feedback->>'strength',p_model,
   case when p_feedback->>'origin'='coach' then 'anthropic' else 'measurements' end,3,p_input_tokens,p_output_tokens,
   jsonb_build_object('analysis',j.analysis,'feedback',p_feedback));
 if s.debited_at is null then
   update public.profiles set sessions_used=sessions_used+1 where id=s.user_id;
   if not found then raise exception 'Profile missing'; end if;
   update public.sessions set debited_at=now() where id=s.id;
 end if;
 update public.session_processing_jobs set status='complete',lease_token=null,lease_expires_at=null,
   completed_at=now(),updated_at=now(),last_error_code=null where session_id=s.id;
 return true;
end $$;

create function public.fail_rehearsal(p_session_id uuid,p_lease_token uuid,p_error_code text,p_retryable boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
 update public.session_processing_jobs set
   status=case when p_retryable and attempt_count<3 then 'retry_wait' else 'failed' end,
   available_at=now()+make_interval(secs=>least(120,15*(2^attempt_count)::integer)),
   lease_token=null,lease_expires_at=null,last_error_code=left(p_error_code,80),updated_at=now()
 where session_id=p_session_id and status='running' and lease_token=p_lease_token and lease_expires_at>now();
 return found;
end $$;

-- Reserve before vendor calls. Failed requests still consume the spend allowance.
create table public.demo_usage_buckets (
  bucket_key text primary key, used integer not null, expires_at timestamptz not null
);
alter table public.demo_usage_buckets enable row level security;
revoke all on public.demo_usage_buckets from anon, authenticated;
grant all on public.demo_usage_buckets to service_role;
create function public.reserve_demo_usage(p_ip_hash text,p_kind text default 'report') returns boolean
language plpgsql security invoker set search_path = '' as $$
declare global_key text; ip_key text; n integer;
begin
 if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' or p_kind is null or p_kind not in ('report','token') then raise exception 'Invalid IP hash'; end if;
 global_key := p_kind||':day:'||to_char(now() at time zone 'UTC','YYYY-MM-DD');
 ip_key := p_kind||':ip:'||p_ip_hash||':'||to_char(now() at time zone 'UTC','YYYY-MM-DD-HH24');
 delete from public.demo_usage_buckets where expires_at<now();
 -- Fixed lock order makes concurrent reservations serial and deadlock-free.
 insert into public.demo_usage_buckets values(global_key,0,now()+interval '2 days') on conflict do nothing;
 select used into n from public.demo_usage_buckets where bucket_key=global_key for update;
 if n>=(case when p_kind='token' then 800 else 400 end) then return false; end if;
 insert into public.demo_usage_buckets values(ip_key,0,now()+interval '2 hours') on conflict do nothing;
 select used into n from public.demo_usage_buckets where bucket_key=ip_key for update;
 if n>=(case when p_kind='token' then 10 else 5 end) then return false; end if;
 update public.demo_usage_buckets set used=used+1 where bucket_key in (global_key,ip_key);
 return true;
end $$;

-- New RPCs are not public endpoints; only trusted application workers invoke them.
do $$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('finalize_rehearsal','enqueue_rehearsal','claim_rehearsal',
   'checkpoint_rehearsal','complete_rehearsal','fail_rehearsal','reserve_demo_usage') loop
   execute format('revoke all on function %s from public, anon, authenticated',f.signature);
   execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;

-- Audio objects are write-once and can only be created for a recording session.
-- This prevents changing a finalized recording under the worker's signed URL.
drop policy if exists recordings_update_own on storage.objects;
drop policy if exists recordings_insert_own on storage.objects;
create policy recordings_insert_own on storage.objects for insert to authenticated with check (
  bucket_id='recordings' and (storage.foldername(name))[1]=(select auth.uid())::text
  and exists(select 1 from public.sessions s where s.user_id=(select auth.uid()) and s.status='recording'
    and s.id::text=split_part(split_part(name,'/',2),'.',1))
);
