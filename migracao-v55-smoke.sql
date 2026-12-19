-- ============================================================
-- DEAD FARM v55 SMOKE — meta diária / ranking_dias
-- Rode no SQL Editor DEPOIS de migracao-v55-meta-diaria.sql.
-- Tudo dentro de BEGIN ... ROLLBACK: nada fica gravado.
-- Falha = "SMOKE FALHOU: ...". Usuários @teste.local.
-- ============================================================

begin;

do $$
declare
  v_hoje date := (now() at time zone 'America/Fortaleza')::date;
  v_ws date := v_hoje - extract(dow from v_hoje)::integer;
  v_inicio timestamptz := v_ws::timestamp at time zone 'America/Fortaleza';
  v_fim timestamptz := (v_ws + 7)::timestamp at time zone 'America/Fortaleza';
  r record;
  n integer;
begin
  insert into public.lideres (nome) values ('SMOKE.LIDER')
  on conflict (nome) do nothing;

  -- Dois membros de teste via auth (trigger cria o perfil).
  insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    ('55000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'dia-a@teste.local', '', now(), '{}', '{"display_name":"DIA.A","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now()),
    ('55000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'dia-b@teste.local', '', now(), '{}', '{"display_name":"DIA.B","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now());

  update public.profiles set approved = true
   where id in ('55000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-000000000002');

  -- A: domingo 300 aprovados + segunda 100 aprovados e 50 pendentes.
  -- B: domingo 650 de sulfur aprovados (dia diferente, recurso diferente).
  insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider, status, created_at) values
    ('55000000-0000-4000-8000-000000000001', 300, 0, 0, 'SMOKE.LIDER', 'aprovada', (v_ws)::timestamp at time zone 'America/Fortaleza' + interval '10 hours'),
    ('55000000-0000-4000-8000-000000000001', 100, 0, 0, 'SMOKE.LIDER', 'aprovada', (v_ws + 1)::timestamp at time zone 'America/Fortaleza' + interval '10 hours'),
    ('55000000-0000-4000-8000-000000000001', 50, 0, 0, 'SMOKE.LIDER', 'pendente', (v_ws + 1)::timestamp at time zone 'America/Fortaleza' + interval '11 hours'),
    ('55000000-0000-4000-8000-000000000002', 0, 650, 0, 'SMOKE.LIDER', 'aprovada', (v_ws)::timestamp at time zone 'America/Fortaleza' + interval '12 hours');

  -- Chama a RPC como o membro A (a trava exige membro aprovado/admin).
  perform set_config('request.jwt.claims', '{"sub":"55000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

  -- ASSERT 1: 7 linhas por membro (um por dia da semana), mesmo sem entrega.
  select count(*) into n from public.ranking_dias(v_inicio, v_fim)
   where user_id = '55000000-0000-4000-8000-000000000001';
  if n <> 7 then
    raise exception 'SMOKE FALHOU: A devia ter 7 dias, tem %', n;
  end if;

  -- ASSERT 2: domingo de A = 300 aprovados, 0 pendentes.
  select * into r from public.ranking_dias(v_inicio, v_fim)
   where user_id = '55000000-0000-4000-8000-000000000001' and dia = v_ws;
  if r.gasolina <> 300 or r.pend_gasolina <> 0 then
    raise exception 'SMOKE FALHOU: domingo de A errado (gas=% pend=%)', r.gasolina, r.pend_gasolina;
  end if;

  -- ASSERT 3: segunda de A = 100 aprovados + 50 pendentes (dia não mistura com domingo).
  select * into r from public.ranking_dias(v_inicio, v_fim)
   where user_id = '55000000-0000-4000-8000-000000000001' and dia = v_ws + 1;
  if r.gasolina <> 100 or r.pend_gasolina <> 50 then
    raise exception 'SMOKE FALHOU: segunda de A errada (gas=% pend=%)', r.gasolina, r.pend_gasolina;
  end if;

  -- ASSERT 4: terça de A zerada (a meta zera todo dia; nada acumula).
  select * into r from public.ranking_dias(v_inicio, v_fim)
   where user_id = '55000000-0000-4000-8000-000000000001' and dia = v_ws + 2;
  if r.gasolina <> 0 or r.sulfur <> 0 or r.madeira <> 0 then
    raise exception 'SMOKE FALHOU: terça de A devia estar zerada';
  end if;

  -- ASSERT 5: domingo de B = 650 sulfur.
  select * into r from public.ranking_dias(v_inicio, v_fim)
   where user_id = '55000000-0000-4000-8000-000000000002' and dia = v_ws;
  if r.sulfur <> 650 then
    raise exception 'SMOKE FALHOU: domingo de B errado (sulfur=%)', r.sulfur;
  end if;

  -- ASSERT 6: admin e seguidor fora; só membros aprovados entram.
  select count(*) into n from public.ranking_dias(v_inicio, v_fim) rd
  join public.profiles p on p.id = rd.user_id
  where coalesce(p.role, 'member') = 'admin' or coalesce(p.tipo_acesso, 'membro') = 'seguidor';
  if n <> 0 then
    raise exception 'SMOKE FALHOU: admin/seguidor vazou no ranking_dias (%)', n;
  end if;

  raise notice 'SMOKE v55 OK';
end;
$$;

rollback;
