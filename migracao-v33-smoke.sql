-- ============================================================
-- DEAD FARM (DF) — v33 SMOKE: inteligência de dados do farm
-- ------------------------------------------------------------
-- Rode no SQL Editor DEPOIS de migracao-v33-inteligencia-farm.sql.
-- Tudo dentro de BEGIN ... ROLLBACK: nada fica gravado.
-- Falha = "SMOKE FALHOU: ...". Usuários @teste.local.
-- ============================================================

begin;

-- Cenário: semana passada fechada (domingo anterior ao atual).
do $$
declare
  v_hoje date := (now() at time zone 'America/Fortaleza')::date;
  v_ws date := v_hoje - extract(dow from v_hoje)::integer - 7;
  r record;
  n integer;
begin
  insert into public.lideres (nome) values ('SMOKE.LIDER')
  on conflict (nome) do nothing;

  -- Meta da semana de teste: 300 de Gasolina.
  insert into public.weekly_goals (week_start, gasolina, sulfur, madeira)
  values (v_ws, 300, 0, 0)
  on conflict (week_start) do update set gasolina = 300, sulfur = 0, madeira = 0;

  -- Dois membros de teste via auth (trigger cria o perfil).
  insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    ('33000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'ritmo-a@teste.local', '', now(), '{}', '{"display_name":"RITMO.A","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now()),
    ('33000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'ritmo-b@teste.local', '', now(), '{}', '{"display_name":"RITMO.B","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now());

  update public.profiles set approved = true
   where id in ('33000000-0000-4000-8000-000000000001', '33000000-0000-4000-8000-000000000002');

  -- A: 300 aprovados (meta completa). B: 100 aprovados + 200 pendentes (aguardando Comando).
  insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider, status, created_at) values
    ('33000000-0000-4000-8000-000000000001', 300, 0, 0, 'SMOKE.LIDER', 'aprovada', (v_ws + 1)::timestamp at time zone 'America/Fortaleza'),
    ('33000000-0000-4000-8000-000000000002', 100, 0, 0, 'SMOKE.LIDER', 'aprovada', (v_ws + 1)::timestamp at time zone 'America/Fortaleza'),
    ('33000000-0000-4000-8000-000000000002', 200, 0, 0, 'SMOKE.LIDER', 'pendente', (v_ws + 2)::timestamp at time zone 'America/Fortaleza');

  -- Dia de evento na quarta da semana de teste: dias de farm = 6.
  insert into public.dias_sem_farm (data, motivo) values (v_ws + 3, 'SMOKE evento')
  on conflict (data) do nothing;

  -- ASSERT 1: semana ancorada no domingo pedido e evento descontado.
  select * into r from public.ritmo_semana(v_ws) where user_id = '33000000-0000-4000-8000-000000000001';
  if r.semana_inicio <> v_ws or r.dias_farm_total <> 6 then
    raise exception 'SMOKE FALHOU: âncora/evento errados (inicio=% total=%)', r.semana_inicio, r.dias_farm_total;
  end if;

  -- ASSERT 2: A bateu a meta → risco verde, ação meta_completa, falta 0.
  if r.risco_geral <> 'verde' or r.acao_sugerida <> 'meta_completa'
     or (r.recursos -> 'gasolina' ->> 'falta')::integer <> 0 then
    raise exception 'SMOKE FALHOU: A devia estar verde/meta_completa (risco=% acao=%)', r.risco_geral, r.acao_sugerida;
  end if;

  -- ASSERT 3: B entregou o que falta mas está pendente → aguardando_comando / aprovar_pendente.
  select * into r from public.ritmo_semana(v_ws) where user_id = '33000000-0000-4000-8000-000000000002';
  if r.risco_geral <> 'aguardando_comando' or r.acao_sugerida <> 'aprovar_pendente'
     or (r.recursos -> 'gasolina' ->> 'falta_com_pendente')::integer <> 0 then
    raise exception 'SMOKE FALHOU: B devia estar aguardando_comando/aprovar_pendente (risco=% acao=%)', r.risco_geral, r.acao_sugerida;
  end if;

  -- ASSERT 4: admin e seguidor fora da lista; só membros aprovados entram.
  select count(*) into n from public.ritmo_semana(v_ws) r2
  join public.profiles p on p.id = r2.user_id
  where coalesce(p.role, 'member') = 'admin' or coalesce(p.tipo_acesso, 'membro') = 'seguidor';
  if n <> 0 then
    raise exception 'SMOKE FALHOU: admin/seguidor vazou no ritmo (%)', n;
  end if;

  -- ASSERT 5: meta_sugerida responde sem erro e com recurso válido.
  select * into r from public.meta_sugerida('gasolina');
  if r.recurso <> 'gasolina' or r.meta_sugerida is null then
    raise exception 'SMOKE FALHOU: meta_sugerida quebrada';
  end if;

  raise notice 'SMOKE v33 OK';
end;
$$;

rollback;
