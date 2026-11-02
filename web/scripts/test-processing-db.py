#!/usr/bin/env python3
"""Real isolated PostgreSQL tests; uses native initdb/pg_ctl/psql, never a configured project."""
import concurrent.futures
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import uuid

WEB = Path(__file__).resolve().parents[1]
MIGRATIONS = WEB / 'supabase' / 'migrations'
for executable in ('initdb', 'pg_ctl', 'psql'):
    if not shutil.which(executable):
        raise SystemExit(f'Missing {executable}; install native PostgreSQL to run database integration tests.')

checks = []
def check(name, value):
    assert value, name
    checks.append(name)
    print(f'PASS {name}', flush=True)

def literal(value):
    return "'" + str(value).replace("'", "''") + "'"

with tempfile.TemporaryDirectory(prefix='speechprep-db-test-') as directory:
    base = Path(directory)
    data, socket = base / 'data', base / 'socket'
    socket.mkdir()
    subprocess.run(['initdb', '-D', str(data), '-U', 'postgres', '--auth=trust', '--no-locale'], check=True, capture_output=True)
    subprocess.run(['pg_ctl', '-D', str(data), '-l', str(base/'postgres.log'), '-o', f"-k {socket} -p 55489 -c listen_addresses=''", '-w', 'start'], check=True, capture_output=True)
    env = {**os.environ, 'PGHOST': str(socket), 'PGPORT': '55489', 'PGUSER': 'postgres', 'PGDATABASE': 'postgres'}
    def sql(statement, role=None, uid=None, expect_error=False):
        pre = f'SET ROLE {role};' if role else ''
        if uid: pre += f"SET request.jwt.claim.sub={literal(uid)};"
        result = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', pre + statement], env=env, capture_output=True, text=True)
        if expect_error:
            return result.returncode != 0
        if result.returncode: raise AssertionError(result.stderr)
        return result.stdout.strip()
    try:
        sql('''
          CREATE ROLE anon NOLOGIN;
          CREATE ROLE authenticated NOLOGIN;
          CREATE ROLE service_role NOLOGIN BYPASSRLS;
          CREATE SCHEMA auth;
          CREATE TABLE auth.users(id uuid PRIMARY KEY, email text);
          CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
            $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
          CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
          CREATE SCHEMA storage;
          CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
          CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text,metadata jsonb, UNIQUE(bucket_id,name));
          ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
          CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array($1,'/') $$;
          GRANT USAGE ON SCHEMA public,auth,storage TO anon,authenticated,service_role;
          GRANT ALL ON SCHEMA public TO service_role;
          ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
          GRANT ALL ON ALL TABLES IN SCHEMA auth,storage TO service_role;
          GRANT ALL ON storage.objects TO authenticated;
        ''')
        for migration in sorted(MIGRATIONS.glob('*.sql')):
            sql(migration.read_text())
        check('all committed migration files apply to fresh PostgreSQL', True)
        owner, other, speech, version, section = [str(uuid.uuid4()) for _ in range(5)]
        sql(f"INSERT INTO auth.users VALUES ({literal(owner)},'owner@example.test'),({literal(other)},'other@example.test');")
        sql(f"INSERT INTO public.speeches(id,user_id,title,current_version) VALUES ({literal(speech)},{literal(owner)},'Test',1); INSERT INTO public.script_versions(id,speech_id,v) VALUES ({literal(version)},{literal(speech)},1); INSERT INTO public.sections(id,script_version_id,position,name,body,target_seconds) VALUES ({literal(section)},{literal(version)},0,'Open','A short test speech',10);", role='service_role')
        stale_version=str(uuid.uuid4())
        sql(f"INSERT INTO script_versions(id,speech_id,v) VALUES ({literal(stale_version)},{literal(speech)},2)",role='service_role')
        check('client cannot insert session against stale version',sql(f"INSERT INTO sessions(user_id,speech_id,script_version_id) VALUES ({literal(owner)},{literal(speech)},{literal(stale_version)})",role='authenticated',uid=owner,expect_error=True))
        invalid_context={'version':1,'sectionIds':[str(uuid.uuid4())],'goal':'delivery','sourceSessionId':None}
        check('client cannot insert foreign practice section',sql(f"INSERT INTO sessions(user_id,speech_id,script_version_id,practice_context) VALUES ({literal(owner)},{literal(speech)},{literal(version)},{literal(json.dumps(invalid_context))})",role='authenticated',uid=owner,expect_error=True))
        invalid_context['sectionIds']=[];invalid_context['sourceSessionId']=str(uuid.uuid4())
        check('client cannot insert unknown source session',sql(f"INSERT INTO sessions(user_id,speech_id,script_version_id,practice_context) VALUES ({literal(owner)},{literal(speech)},{literal(version)},{literal(json.dumps(invalid_context))})",role='authenticated',uid=owner,expect_error=True))
        client_session=str(uuid.uuid4())
        valid_context={'version':1,'sectionIds':[section],'goal':'delivery','sourceSessionId':None}
        sql(f"INSERT INTO sessions(id,user_id,speech_id,script_version_id,practice_context) VALUES ({literal(client_session)},{literal(owner)},{literal(speech)},{literal(version)},{literal(json.dumps(valid_context))})",role='authenticated',uid=owner)
        check('client may insert own current-version practice context',sql(f"SELECT count(*) FROM sessions WHERE id={literal(client_session)}")=='1')
        check('storage upload requires matching recording session',sql(f"INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('recordings',{literal(owner+'/'+str(uuid.uuid4())+'.webm')},'{{}}')",role='authenticated',uid=owner,expect_error=True))
        def session():
            sid=str(uuid.uuid4())
            path=f'{owner}/{sid}.webm'
            sql(f"INSERT INTO public.sessions(id,user_id,speech_id,script_version_id) VALUES ({literal(sid)},{literal(owner)},{literal(speech)},{literal(version)}); INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('recordings',{literal(path)},'{{\"size\":100}}');",role='service_role')
            return sid,path
        def finalize(sid,path):
            return sql(f"SELECT public.finalize_rehearsal({literal(sid)},{literal(owner)},{literal(path)},'audio/webm',100,10000,'[]');",role='service_role')
        def claim(sid):
            return sql(f"SELECT lease_token FROM public.claim_rehearsal({literal(sid)});",role='service_role')
        analysis = {'version':1,'test':True}
        transcript={'text':'A short test speech','words':[],'fillerCount':0,'pauseCount':0}
        metric=[{'sectionId':section,'position':0,'actualSeconds':10,'targetSeconds':10,'deltaSeconds':0,'wpm':24,'fillerCount':0,'pauseMsTotal':0,'wordStartIdx':0,'wordEndIdx':3}]
        feedback={'version':1,'verdict':'Practice this thought','strength':'Your words came through','priority':None,'origin':'measurements'}
        def checkpoint(sid,token):
            return sql(f"SELECT public.checkpoint_rehearsal({literal(sid)},{literal(token)},{literal(json.dumps(transcript))},{literal(json.dumps(metric))},{literal(json.dumps(analysis))});",role='service_role')
        def complete(sid,token):
            return sql(f"SELECT public.complete_rehearsal({literal(sid)},{literal(token)},{literal(json.dumps(feedback))},'measurements-v1',0,0);",role='service_role')
        sid,path=session()
        check('foreign upload path rejected',sql(f"SELECT public.finalize_rehearsal({literal(sid)},{literal(owner)},{literal(other+'/foreign.webm')},'audio/webm',100,10000,'[]');",role='service_role',expect_error=True))
        check('foreign owner rejected',sql(f"SELECT public.finalize_rehearsal({literal(sid)},{literal(other)},{literal(path)},'audio/webm',100,10000,'[]');",role='service_role',expect_error=True))
        check('null metadata rejected',sql(f"SELECT public.finalize_rehearsal({literal(sid)},{literal(owner)},NULL,'audio/webm',100,10000,'[]');",role='service_role',expect_error=True))
        check('finalization persists queue atomically',finalize(sid,path)==speech and sql(f"SELECT status FROM session_processing_jobs WHERE session_id={literal(sid)}")=='queued')
        check('finalized recording cannot be overwritten',sql(f"UPDATE storage.objects SET metadata='{{\"size\":101}}' WHERE name={literal(path)} RETURNING name",role='authenticated',uid=owner)=='')
        check('idempotent finalization does not duplicate job',finalize(sid,path)==speech and sql(f"SELECT count(*) FROM session_processing_jobs WHERE session_id={literal(sid)}")=='1')
        check('changed finalized metadata rejected',sql(f"SELECT public.finalize_rehearsal({literal(sid)},{literal(owner)},{literal(path)},'audio/webm',100,9999,'[]');",role='service_role',expect_error=True))
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            leases=list(pool.map(lambda _:claim(sid),range(2)))
        check('concurrent claimers obtain exactly one lease',sum(bool(x) for x in leases)==1)
        token=next(x for x in leases if x)
        for view in ('current_script', 'session_summaries', 'entitlements'):
            check(f'{view} hides rows from anonymous callers', sql(f'SELECT count(*) FROM {view}', role='anon') == '0')
            check(f'{view} hides other owners', sql(f"SELECT count(*) FROM {view} WHERE user_id <> {literal(other)}", role='authenticated', uid=other) == '0')
            check(f'{view} retains owner reads', int(sql(f'SELECT count(*) FROM {view}', role='authenticated', uid=owner)) > 0)
        check('anonymous cannot invoke session reaper', sql('SELECT public.reap_stuck_sessions()', role='anon', expect_error=True))
        check('owner sees own job',sql('SELECT count(*) FROM session_processing_jobs',role='authenticated',uid=owner)=='1')
        check('other user cannot see job',sql('SELECT count(*) FROM session_processing_jobs',role='authenticated',uid=other)=='0')
        check('anonymous cannot execute worker RPC',sql('SELECT * FROM claim_rehearsal()',role='anon',expect_error=True))
        check('owner cannot execute worker RPC',sql('SELECT * FROM claim_rehearsal()',role='authenticated',uid=owner,expect_error=True))
        check('owner cannot rewrite processing inputs',sql(f"UPDATE sessions SET audio_path='other' WHERE id={literal(sid)}",role='authenticated',uid=owner,expect_error=True))
        check('owner cannot insert generated report',sql(f"INSERT INTO ai_reports(session_id,user_id) VALUES ({literal(sid)},{literal(owner)})",role='authenticated',uid=owner,expect_error=True))
        sql(f"UPDATE session_processing_jobs SET lease_expires_at=now()-interval '1 second' WHERE session_id={literal(sid)}")
        token2=claim(sid)
        check('expired lease gets new fencing token',bool(token2) and token2!=token)
        check('stale worker cannot checkpoint',checkpoint(sid,token)=='f')
        check('current worker checkpoints transcript and metrics',checkpoint(sid,token2)=='t')
        check('checkpoint advances to coaching with partial analysis',sql(f"SELECT stage||':'||(analysis IS NOT NULL)::text FROM session_processing_jobs WHERE session_id={literal(sid)}")=='coaching:true')
        check('stale worker cannot complete',complete(sid,token)=='f')
        check('stale worker cannot fail new lease',sql(f"SELECT fail_rehearsal({literal(sid)},{literal(token)},'timeout',true)",role='service_role')=='f')
        # Force a late transaction failure to prove report + debit rollback together.
        sql("CREATE FUNCTION fail_test_debit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test debit failure'; END $$; CREATE TRIGGER test_debit BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION fail_test_debit();")
        check('completion transaction errors when debit fails',sql(f"SELECT complete_rehearsal({literal(sid)},{literal(token2)},{literal(json.dumps(feedback))},'test',0,0)",role='service_role',expect_error=True))
        check('failed completion left no report and no debit',sql(f"SELECT (SELECT count(*) FROM ai_reports WHERE session_id={literal(sid)})||':'||(SELECT sessions_used FROM profiles WHERE id={literal(owner)})")=='0:0')
        sql('DROP TRIGGER test_debit ON profiles; DROP FUNCTION fail_test_debit();')
        check('completion succeeds once',complete(sid,token2)=='t' and complete(sid,token2)=='f')
        check('one report delivery debits exactly once',sql(f"SELECT sessions_used FROM profiles WHERE id={literal(owner)}")=='1')
        active=[]
        for _ in range(2):
            x,p=session();finalize(x,p);t=claim(x);checkpoint(x,t);active.append((x,t))
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            results=list(pool.map(lambda pair:complete(*pair),active))
        check('two sessions complete concurrently without lost increment',results==['t','t'] and sql(f"SELECT sessions_used FROM profiles WHERE id={literal(owner)}")=='3')
        failed,p=session();finalize(failed,p)
        for attempt in range(3):
            t=claim(failed)
            sql(f"SELECT fail_rehearsal({literal(failed)},{literal(t)},'provider_timeout',true)",role='service_role')
            sql(f"UPDATE session_processing_jobs SET available_at=now()-interval '1 second' WHERE session_id={literal(failed)}")
        check('bounded retries become terminal',sql(f"SELECT status FROM session_processing_jobs WHERE session_id={literal(failed)}")=='failed' and not claim(failed))
        sql(f"SELECT enqueue_rehearsal({literal(failed)},{literal(owner)},true)",role='service_role')
        check('explicit retry resets failed job',sql(f"SELECT status||':'||attempt_count FROM session_processing_jobs WHERE session_id={literal(failed)}")=='queued:0')
        terminal,p=session();finalize(terminal,p);terminal_token=claim(terminal)
        sql(f"SELECT public.fail_rehearsal({literal(terminal)},{literal(terminal_token)},'alignment_too_large',false);",role='service_role')
        sql(f"SELECT public.enqueue_rehearsal({literal(terminal)},{literal(owner)},true);",role='service_role')
        check('explicit retry cannot restart permanent alignment failure',sql(f"SELECT status FROM session_processing_jobs WHERE session_id={literal(terminal)}")=='failed')
        crash,p=session();finalize(crash,p);claim(crash)
        sql(f"UPDATE session_processing_jobs SET attempt_count=3,lease_expires_at=now()-interval '1 second' WHERE session_id={literal(crash)}")
        check('crashed exhausted job becomes terminal on drain',not claim(crash) and sql(f"SELECT status FROM session_processing_jobs WHERE session_id={literal(crash)}")=='failed')
        # Concurrent quota reservation must fail closed at five, not merely count successes later.
        with concurrent.futures.ThreadPoolExecutor(8) as pool:
            reservations=list(pool.map(lambda _:sql("SELECT reserve_demo_usage(repeat('a',64))",role='service_role'),range(8)))
        check('atomic demo quota permits five of eight concurrent attempts',reservations.count('t')==5)
        check('denied reservations do not consume global quota',sql("SELECT used FROM demo_usage_buckets WHERE bucket_key LIKE 'report:day:%'")=='5')
        sql("UPDATE demo_usage_buckets SET used=400 WHERE bucket_key LIKE 'report:day:%'")
        check('global demo quota denies new IP',sql("SELECT reserve_demo_usage(repeat('b',64))",role='service_role')=='f')
        check('client cannot alter quota',sql("UPDATE demo_usage_buckets SET used=0",role='authenticated',uid=owner,expect_error=True))
        print(json.dumps({'checks':len(checks),'result':'passed','database':'isolated native PostgreSQL'},indent=2))
    finally:
        subprocess.run(['pg_ctl','-D',str(data),'-m','immediate','-w','stop'],check=False,capture_output=True)
