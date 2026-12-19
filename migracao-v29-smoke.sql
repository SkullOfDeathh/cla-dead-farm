-- ============================================================
-- DEAD FARM (DF) — v29 SMOKE: teste transacional das travas
-- ------------------------------------------------------------
-- Rode no SQL Editor DEPOIS de migracao-v29-travas.sql.
-- Tudo acontece dentro de BEGIN ... ROLLBACK: nada fica gravado.
-- Se qualquer assert falhar, o script para com "SMOKE FALHOU: ...".
-- Usuários de teste: e-mails @teste.local, UUIDs fixos 10000000-...-000N.
-- ============================================================

begin;

create temp table smoke_ids (k text primary key, v bigint);
grant all on smoke_ids to authenticated;

-- ---------- cenário base (contexto interno, sem JWT) ----------
insert into public.codigos_entrada (codigo, usos_max)
values ('SMOKE-1USO', 1)
on conflict (codigo) do nothing;

insert into public.lideres (nome) values ('SMOKE.LIDER')
on conflict (nome) do nothing;

-- Cadastros simulados: o trigger on_auth_user_created cria os perfis.
-- 0001 admin futuro | 0002 sargento | 0003 membro A (ID SMOKE-ID-1)
-- 0004 seguidor B   | 0005 código errado | 0006 ID duplicado
-- 0007 código 1 uso (pega) | 0008 código 1 uso (perde) | 0009 gerente de permissões
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'smoke-admin@teste.local',    '', now(), '{}', '{"display_name":"SMOKE.ADMIN"}', now(), now()),
  ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'smoke-sargento@teste.local', '', now(), '{}', '{"display_name":"SMOKE.SARGENTO","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now()),
  ('10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'smoke-a@teste.local',        '', now(), '{}', '{"display_name":"SMOKE.A","codigo_entrada":"DEAD-ENTRADA-2026","id_oxide":"SMOKE-ID-1"}', now(), now()),
  ('10000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'smoke-b@teste.local',        '', now(), '{}', '{"display_name":"SMOKE.B"}', now(), now()),
  ('10000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'smoke-c@teste.local',        '', now(), '{}', '{"display_name":"SMOKE.C","codigo_entrada":"ERRADO-XXX"}', now(), now()),
  ('10000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'smoke-d@teste.local',        '', now(), '{}', '{"display_name":"SMOKE.D","codigo_entrada":"DEAD-ENTRADA-2026","id_oxide":"SMOKE-ID-1"}', now(), now()),
  ('10000000-0000-4000-8000-000000000009', 'authenticated', 'authenticated', 'smoke-g@teste.local',        '', now(), '{}', '{"display_name":"SMOKE.G","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now());

-- Código de uso único em inserts separados: E pega o uso, F perde.
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('10000000-0000-4000-8000-000000000007', 'authenticated', 'authenticated', 'smoke-e@teste.local', '', now(), '{}', '{"display_name":"SMOKE.E","codigo_entrada":"SMOKE-1USO"}', now(), now());

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('10000000-0000-4000-8000-000000000008', 'authenticated', 'authenticated', 'smoke-f@teste.local', '', now(), '{}', '{"display_name":"SMOKE.F","codigo_entrada":"SMOKE-1USO"}', now(), now());

-- ---------- T1: classificações do cadastro ----------
do $$
declare
  p record;
begin
  select * into p from public.profiles where id = '10000000-0000-4000-8000-000000000003';
  if p.tipo_acesso <> 'membro' or p.convite_status <> 'valido' or p.approved <> false or p.id_oxide <> 'SMOKE-ID-1' then
    raise exception 'SMOKE FALHOU: membro A classificado errado (% / % / aprovado=%)', p.tipo_acesso, p.convite_status, p.approved;
  end if;

  select * into p from public.profiles where id = '10000000-0000-4000-8000-000000000004';
  if p.tipo_acesso <> 'seguidor' or p.convite_status <> 'sem_codigo' or p.approved <> true then
    raise exception 'SMOKE FALHOU: seguidor B classificado errado (% / %)', p.tipo_acesso, p.convite_status;
  end if;

  select * into p from public.profiles where id = '10000000-0000-4000-8000-000000000005';
  if p.tipo_acesso <> 'seguidor' or p.convite_status <> 'invalido' then
    raise exception 'SMOKE FALHOU: código errado não virou seguidor/invalido (% / %)', p.tipo_acesso, p.convite_status;
  end if;

  select * into p from public.profiles where id = '10000000-0000-4000-8000-000000000006';
  if p.id_oxide is not null or p.id_conflito <> true or p.tipo_acesso <> 'membro' then
    raise exception 'SMOKE FALHOU: ID duplicado deveria nascer sem ID e com id_conflito (id=%, conflito=%)', p.id_oxide, p.id_conflito;
  end if;

  select * into p from public.profiles where id = '10000000-0000-4000-8000-000000000007';
  if p.tipo_acesso <> 'membro' or p.convite_status <> 'valido' then
    raise exception 'SMOKE FALHOU: primeiro uso do código único deveria ser membro';
  end if;

  select * into p from public.profiles where id = '10000000-0000-4000-8000-000000000008';
  if p.tipo_acesso <> 'seguidor' or p.convite_status <> 'invalido' then
    raise exception 'SMOKE FALHOU: segundo uso do código único deveria ser seguidor/invalido';
  end if;

  if (select usos from public.codigos_entrada where codigo = 'SMOKE-1USO') <> 1 then
    raise exception 'SMOKE FALHOU: consumo atômico do código não parou em 1 uso';
  end if;

  raise notice 'SMOKE OK: classificações de cadastro + ID duplicado + código atômico';
end $$;

-- ---------- promoções do cenário ----------
update public.profiles set role = 'admin', approved = true, tipo_acesso = 'membro'
 where id = '10000000-0000-4000-8000-000000000001';

update public.profiles set approved = true,
  patente_id = (select id from public.patentes where nome = 'SARGENTO')
 where id = '10000000-0000-4000-8000-000000000002';

update public.profiles set approved = true,
  patente_id = (select id from public.patentes where nome = 'SOLDADO')
 where id = '10000000-0000-4000-8000-000000000003';

insert into public.patentes (nome, ordem, descricao) values ('SMOKE PATENTE', 99, 'Patente de teste do smoke v29')
on conflict (nome) do nothing;

insert into public.patente_permissoes (patente_id, permissao_chave, permitido)
select id, 'permissoes_gerenciar', true from public.patentes where nome = 'SMOKE PATENTE'
on conflict (patente_id, permissao_chave) do update set permitido = true;

update public.profiles set approved = true,
  patente_id = (select id from public.patentes where nome = 'SMOKE PATENTE')
 where id = '10000000-0000-4000-8000-000000000009';

-- Ficha 900 ligada ao ID do membro A
insert into public.registros_membros (numero, nome, nick_oxide, id_oxide, idade, observacao, status)
values (900, 'SMOKE FICHA', 'SMOKE.A', 'SMOKE-ID-1', 30, 'segredo smoke', 'ativo')
on conflict (numero) do nothing;

-- ============================================================
-- Daqui pra baixo: chamadas como usuário logado (role authenticated)
-- ============================================================
set local role authenticated;

-- ---------- T2: sargento não vira admin nem muda a própria patente ----------
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
begin
  begin
    update public.profiles set role = 'admin' where id = '10000000-0000-4000-8000-000000000002';
    raise exception 'SMOKE FALHOU: PATCH role=admin passou para não-admin';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: PATCH role bloqueado (%)', sqlerrm;
  end;

  begin
    update public.profiles set patente_id = (select id from public.patentes where nome = 'COMANDO')
     where id = '10000000-0000-4000-8000-000000000002';
    raise exception 'SMOKE FALHOU: sargento mudou a própria patente';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: auto-promoção de patente bloqueada (%)', sqlerrm;
  end;

  begin
    update public.profiles set numero_membro = 999 where id = '10000000-0000-4000-8000-000000000003';
    raise exception 'SMOKE FALHOU: numero_membro foi alterado por não-admin';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: numero_membro imutável (%)', sqlerrm;
  end;
end $$;

-- ---------- T3: entrega nasce pendente mesmo pedindo aprovada ----------
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

do $$
declare
  v_id bigint;
  v_status text;
  v_criada timestamptz;
begin
  insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider, status, created_at)
  values ('10000000-0000-4000-8000-000000000003', 50, 0, 0, 'SMOKE.LIDER', 'aprovada', '2020-01-01T00:00:00Z')
  returning id into v_id;

  insert into smoke_ids values ('entrega_a', v_id);

  select status, created_at into v_status, v_criada from public.deliveries where id = v_id;
  if v_status <> 'pendente' then
    raise exception 'SMOKE FALHOU: entrega nasceu % em vez de pendente', v_status;
  end if;
  if v_criada < now() - interval '5 minutes' then
    raise exception 'SMOKE FALHOU: created_at forjado (2020) foi aceito';
  end if;
  raise notice 'SMOKE OK: entrega nasce pendente, com data de agora';

  begin
    insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider)
    values ('10000000-0000-4000-8000-000000000003', 10, 0, 0, 'NAO.EXISTE');
    raise exception 'SMOKE FALHOU: líder inexistente foi aceito';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: líder inexistente bloqueado (%)', sqlerrm;
  end;

  begin
    insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider)
    values ('10000000-0000-4000-8000-000000000003', 100001, 0, 0, 'SMOKE.LIDER');
    raise exception 'SMOKE FALHOU: teto de recurso foi furado';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: teto de recurso bloqueado (%)', sqlerrm;
  end;
end $$;

-- ---------- T4: autoaprovação bloqueada; aprovação legítima passa ----------
do $$
declare v_id bigint := (select v from smoke_ids where k = 'entrega_a');
begin
  begin
    update public.deliveries set status = 'aprovada' where id = v_id;
    raise exception 'SMOKE FALHOU: membro sem permissão aprovou a própria entrega';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: decisão sem permissão bloqueada (%)', sqlerrm;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
declare
  v_id bigint := (select v from smoke_ids where k = 'entrega_a');
  v_propria bigint;
  v_status text;
begin
  update public.deliveries set status = 'aprovada' where id = v_id;
  select status into v_status from public.deliveries where id = v_id;
  if v_status <> 'aprovada' then
    raise exception 'SMOKE FALHOU: aprovação legítima do sargento não passou';
  end if;
  raise notice 'SMOKE OK: sargento aprovou entrega de outro membro';

  insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider)
  values ('10000000-0000-4000-8000-000000000002', 10, 0, 0, 'SMOKE.LIDER')
  returning id into v_propria;
  insert into smoke_ids values ('entrega_sargento', v_propria);

  begin
    update public.deliveries set status = 'aprovada' where id = v_propria;
    raise exception 'SMOKE FALHOU: aprovador aprovou a própria entrega';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: autoaprovação do aprovador bloqueada (%)', sqlerrm;
  end;
end $$;

-- ---------- T5: edição volta pra pendente; dono não apaga aprovada ----------
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

do $$
declare
  v_id bigint := (select v from smoke_ids where k = 'entrega_a');
  v_status text;
begin
  update public.deliveries set gasolina = 60 where id = v_id;
  select status into v_status from public.deliveries where id = v_id;
  if v_status <> 'pendente' then
    raise exception 'SMOKE FALHOU: edição de entrega aprovada não voltou pra pendente (status=%)', v_status;
  end if;
  raise notice 'SMOKE OK: edição voltou pra análise do Comando';
end $$;

select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
update public.deliveries set status = 'aprovada' where id = (select v from smoke_ids where k = 'entrega_a');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

do $$
declare v_id bigint := (select v from smoke_ids where k = 'entrega_a');
begin
  delete from public.deliveries where id = v_id;
  if not exists (select 1 from public.deliveries where id = v_id) then
    raise exception 'SMOKE FALHOU: dono apagou entrega aprovada';
  end if;
  raise notice 'SMOKE OK: dono não apaga entrega aprovada';
end $$;

select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
update public.deliveries set status = 'rejeitada' where id = (select v from smoke_ids where k = 'entrega_a');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

do $$
declare v_id bigint := (select v from smoke_ids where k = 'entrega_a');
begin
  delete from public.deliveries where id = v_id;
  if exists (select 1 from public.deliveries where id = v_id) then
    raise exception 'SMOKE FALHOU: dono não conseguiu apagar entrega rejeitada';
  end if;
  raise notice 'SMOKE OK: dono apaga entrega rejeitada';
end $$;

-- ---------- T6: ID vinculado exige confirmação; formato e duplicado ----------
do $$
begin
  begin
    perform public.salvar_meu_id_oxide('SMOKE-ID-2');
    raise exception 'SMOKE FALHOU: troca de ID vinculado passou sem confirmação';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    if sqlerrm not like 'id_vinculado%' then raise exception 'SMOKE FALHOU: erro esperado id_vinculado, veio: %', sqlerrm; end if;
    raise notice 'SMOKE OK: ID vinculado pede confirmação';
  end;

  begin
    perform public.salvar_meu_id_oxide('!!');
    raise exception 'SMOKE FALHOU: formato inválido foi aceito';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    if sqlerrm not like 'formato%' then raise exception 'SMOKE FALHOU: erro esperado formato, veio: %', sqlerrm; end if;
    raise notice 'SMOKE OK: formato inválido bloqueado';
  end;

  perform public.salvar_meu_id_oxide('SMOKE-ID-2', true);
  if (select id_alterado_em from public.profiles where id = '10000000-0000-4000-8000-000000000003') is null then
    raise exception 'SMOKE FALHOU: troca confirmada não registrou id_alterado_em';
  end if;
  raise notice 'SMOKE OK: troca confirmada registrou id_alterado_em';
end $$;

select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000004","role":"authenticated"}', true);

do $$
begin
  begin
    perform public.salvar_meu_id_oxide('SMOKE-ID-2');
    raise exception 'SMOKE FALHOU: ID duplicado foi aceito na troca';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    if sqlerrm not like 'id_duplicado%' then raise exception 'SMOKE FALHOU: erro esperado id_duplicado, veio: %', sqlerrm; end if;
    raise notice 'SMOKE OK: ID duplicado bloqueado na troca';
  end;
end $$;

-- ---------- T7: máscara do seguidor + própria ficha completa ----------
do $$
declare r record;
begin
  select * into r from public.listar_registros() where numero = 900;
  if r.idade is not null or r.observacao is not null or r.id_oxide <> '•••D-1' then
    raise exception 'SMOKE FALHOU: seguidor viu ficha sem máscara (idade=%, id=%)', r.idade, r.id_oxide;
  end if;
  raise notice 'SMOKE OK: seguidor vê ficha mascarada';

  if (select count(*) from public.registros_membros) <> 0 then
    raise exception 'SMOKE FALHOU: seguidor leu registros_membros direto pela tabela';
  end if;
  raise notice 'SMOKE OK: leitura direta da tabela fechada pro seguidor';

  perform public.salvar_meu_id_oxide('SMOKE-ID-1');
  select * into r from public.listar_registros() where numero = 900;
  if r.idade <> 30 or r.id_oxide <> 'SMOKE-ID-1' then
    raise exception 'SMOKE FALHOU: própria ficha não veio completa pro dono do ID';
  end if;
  raise notice 'SMOKE OK: própria ficha completa pro dono do ID';
end $$;

-- ---------- T8: guarda de patente_permissoes ----------
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000009","role":"authenticated"}', true);

do $$
declare
  v_smoke uuid := (select id from public.patentes where nome = 'SMOKE PATENTE');
  v_soldado uuid := (select id from public.patentes where nome = 'SOLDADO');
begin
  begin
    insert into public.patente_permissoes (patente_id, permissao_chave, permitido)
    values (v_smoke, 'membros_gerenciar', true);
    raise exception 'SMOKE FALHOU: gerente editou a própria patente';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: própria patente protegida (%)', sqlerrm;
  end;

  begin
    update public.patente_permissoes set permitido = true
     where patente_id = v_soldado and permissao_chave = 'membros_gerenciar';
    raise exception 'SMOKE FALHOU: chave crítica ligada por não-admin';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: chave crítica protegida (%)', sqlerrm;
  end;

  update public.patente_permissoes set permitido = true
   where patente_id = v_soldado and permissao_chave = 'farm_metas';
  if not exists (select 1 from public.patente_permissoes where patente_id = v_soldado and permissao_chave = 'farm_metas' and permitido) then
    raise exception 'SMOKE FALHOU: edição legítima de permissão comum foi bloqueada';
  end if;
  raise notice 'SMOKE OK: permissão comum editável pelo gerente';
end $$;

-- ---------- T9: último admin protegido ----------
reset role;
update public.profiles set role = 'member'
 where role = 'admin' and id <> '10000000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

do $$
begin
  begin
    update public.profiles set approved = false where id = '10000000-0000-4000-8000-000000000001';
    raise exception 'SMOKE FALHOU: último admin foi desaprovado';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: último admin protegido (%)', sqlerrm;
  end;
end $$;

reset role;

select 'SMOKE V29 OK — todas as travas responderam como esperado (rollback a seguir)' as resultado;

rollback;
