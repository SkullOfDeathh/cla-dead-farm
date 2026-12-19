-- ============================================================
-- DEAD FARM v56 SMOKE — fichas seguras / listar_registros
-- Rode no SQL Editor DEPOIS de migracao-v56-fichas-seguras.sql.
-- Tudo dentro de BEGIN ... ROLLBACK: nada fica gravado.
-- Falha = "SMOKE FALHOU: ...". Usuários @teste.local.
-- Cobertura: membro comum não vê idade/ID/nível alheio nem
-- reprovado; própria ficha completa; gerente vê tudo;
-- seguidor zero linhas; leitura direta bloqueada pro comum.
-- ============================================================

begin;

do $$
declare
  r record;
  n integer;
  v_soldado uuid;
  v_sargento uuid;
begin
  select id into v_soldado from public.patentes where nome = 'SOLDADO';
  select id into v_sargento from public.patentes where nome = 'SARGENTO';
  if v_soldado is null or v_sargento is null then
    raise exception 'SMOKE FALHOU: patentes SOLDADO/SARGENTO não encontradas';
  end if;

  -- Três contas de teste via auth (trigger cria o perfil).
  insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    ('56000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'ficha-comum@teste.local', '', now(), '{}', '{"display_name":"FICHA.COMUM","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now()),
    ('56000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'ficha-gerente@teste.local', '', now(), '{}', '{"display_name":"FICHA.GERENTE","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now()),
    ('56000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'ficha-seguidor@teste.local', '', now(), '{}', '{"display_name":"FICHA.SEGUIDOR"}', now(), now());

  update public.profiles set approved = true, patente_id = v_soldado, id_oxide = '111000111'
   where id = '56000000-0000-4000-8000-000000000001';
  update public.profiles set approved = true, patente_id = v_sargento, id_oxide = '222000222'
   where id = '56000000-0000-4000-8000-000000000002';

  -- Fichas: 901 = do membro comum; 902 = de outro; 903 = reprovado.
  insert into public.registros_membros (numero, nome, nick_oxide, id_oxide, idade, nivel_oxide, data_registro, status, observacao) values
    (901, 'FICHA.COMUM', 'FICHA.COMUM', '111000111', 30, '50', date '2026-01-01', 'ativo', 'ficha do comum'),
    (902, 'OUTRO.MEMBRO', 'OUTRO.MEMBRO', '999000999', 40, '60', date '2026-01-02', 'ativo', 'ficha alheia'),
    (903, 'REPROVADO.X', 'REPROVADO.X', '888000888', 22, '10', date '2026-01-03', 'reprovado', 'não deve aparecer');

  -- ---- Membro comum ----
  perform set_config('request.jwt.claims', '{"sub":"56000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

  select * into r from public.listar_registros() where numero = 901;
  if not found or r.completa is not true or r.idade <> 30 or r.id_oxide <> '111000111' then
    raise exception 'SMOKE FALHOU: própria ficha devia vir completa pro membro comum';
  end if;

  select * into r from public.listar_registros() where numero = 902;
  if not found then
    raise exception 'SMOKE FALHOU: ficha pública 902 devia aparecer pro membro comum';
  end if;
  if r.completa is not false or r.idade is not null or r.id_oxide is not null
     or r.nivel_oxide is not null or r.data_registro is not null or r.observacao is not null
     or r.profile_id is not null then
    raise exception 'SMOKE FALHOU: ficha alheia vazou campo sensível (idade=%, id=%, nivel=%)', r.idade, r.id_oxide, r.nivel_oxide;
  end if;
  if r.codigo <> 'D-902' or r.nick_oxide <> 'OUTRO.MEMBRO' or r.status <> 'ativo' then
    raise exception 'SMOKE FALHOU: ficha pública perdeu campo público (codigo=%, nick=%, status=%)', r.codigo, r.nick_oxide, r.status;
  end if;

  select count(*) into n from public.listar_registros() where numero = 903;
  if n <> 0 then
    raise exception 'SMOKE FALHOU: reprovado apareceu pro membro comum';
  end if;

  -- Leitura direta da tabela bloqueada pro membro comum.
  set local role authenticated;
  select count(*) into n from public.registros_membros where numero in (901, 902, 903);
  reset role;
  if n <> 0 then
    raise exception 'SMOKE FALHOU: leitura direta liberou % fichas pro membro comum', n;
  end if;

  -- ---- Gerente (SARGENTO tem membros_gerenciar) ----
  perform set_config('request.jwt.claims', '{"sub":"56000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

  select * into r from public.listar_registros() where numero = 902;
  if not found or r.completa is not true or r.idade <> 40 or r.id_oxide <> '999000999' or r.nivel_oxide <> '60' then
    raise exception 'SMOKE FALHOU: gerente devia ver a ficha 902 completa';
  end if;

  select count(*) into n from public.listar_registros() where numero = 903;
  if n <> 1 then
    raise exception 'SMOKE FALHOU: gerente devia ver o reprovado 903';
  end if;

  set local role authenticated;
  select count(*) into n from public.registros_membros where numero in (901, 902, 903);
  reset role;
  if n <> 3 then
    raise exception 'SMOKE FALHOU: leitura direta do gerente devia ver 3 fichas, viu %', n;
  end if;

  -- ---- Seguidor ----
  perform set_config('request.jwt.claims', '{"sub":"56000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

  select count(*) into n from public.listar_registros();
  if n <> 0 then
    raise exception 'SMOKE FALHOU: seguidor recebeu % linhas', n;
  end if;

  raise notice 'SMOKE v56 OK';
end;
$$;

rollback;
