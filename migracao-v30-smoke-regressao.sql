-- ============================================================
-- DEAD FARM (DF) — v30 SMOKE DE REGRESSÃO (Agente de Testes/QA)
-- ------------------------------------------------------------
-- Rode no SQL Editor DEPOIS de migracao-v29-travas.sql e do smoke v29.
-- Complementa o smoke v29: cobre as regressões nomeadas BUG-2..BUG-10
-- e os buracos que o v29 não testa (seguidor inserindo entrega, editar
-- entrega alheia, código expirado/esgotado, madeira=650, pendentes de
-- semanas anteriores, último admin se rebaixando pelo role etc.).
-- Tudo dentro de BEGIN ... ROLLBACK: nada fica gravado.
-- Falha = "SMOKE FALHOU: ...". Usuários @teste.local, UUIDs 20000000-...-000N.
-- ============================================================

begin;

create temp table qa_ids (k text primary key, v bigint);
grant all on qa_ids to authenticated;

-- ---------- cenário base (contexto interno, sem JWT) ----------
insert into public.codigos_entrada (codigo, usos_max, expira_em)
values ('QA-1USO', 1, null), ('QA-EXPIRADO', null, now() - interval '1 day')
on conflict (codigo) do nothing;

insert into public.lideres (nome) values ('QA.LIDER')
on conflict (nome) do nothing;

-- 0001 admin | 0002 comando (SARGENTO) | 0003 soldado A (ID QA-ID-A)
-- 0004 soldado B | 0005 seguidor | 0006 novo sem código (numero_membro)
-- 0007 código expirado | 0008 código 1 uso (pega) | 0009 código 1 uso (perde)
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('20000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'qa-admin@teste.local',   '', now(), '{}', '{"display_name":"QA.ADMIN"}', now(), now()),
  ('20000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'qa-comando@teste.local', '', now(), '{}', '{"display_name":"QA.COMANDO","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now()),
  ('20000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'qa-a@teste.local',       '', now(), '{}', '{"display_name":"QA.A","codigo_entrada":"DEAD-ENTRADA-2026","id_oxide":"QA-ID-A"}', now(), now()),
  ('20000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'qa-b@teste.local',       '', now(), '{}', '{"display_name":"QA.B","codigo_entrada":"DEAD-ENTRADA-2026"}', now(), now()),
  ('20000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'qa-seg@teste.local',     '', now(), '{}', '{"display_name":"QA.SEG"}', now(), now()),
  ('20000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'qa-novo@teste.local',    '', now(), '{}', '{"display_name":"QA.NOVO"}', now(), now()),
  ('20000000-0000-4000-8000-000000000007', 'authenticated', 'authenticated', 'qa-exp@teste.local',     '', now(), '{}', '{"display_name":"QA.EXP","codigo_entrada":"QA-EXPIRADO"}', now(), now());

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('20000000-0000-4000-8000-000000000008', 'authenticated', 'authenticated', 'qa-u1@teste.local', '', now(), '{}', '{"display_name":"QA.U1","codigo_entrada":"QA-1USO"}', now(), now());

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('20000000-0000-4000-8000-000000000009', 'authenticated', 'authenticated', 'qa-u2@teste.local', '', now(), '{}', '{"display_name":"QA.U2","codigo_entrada":"QA-1USO"}', now(), now());

-- ---------- R-CAD-3 (BUG-2 + BUG-3): cadastro nunca quebra por trigger ----------
do $$
declare
  v_def text;
begin
  -- Todos os 9 cadastros acima criaram perfil (se o trigger quebrasse,
  -- o insert em auth.users já teria falhado — BUG-2 "aprovado"/BUG-3 role).
  if (select count(*) from public.profiles where id::text like '20000000-0000-4000-8000-%') <> 9 then
    raise exception 'SMOKE FALHOU: nem todo cadastro criou perfil (trigger de cadastro quebrado?)';
  end if;

  -- Nenhum perfil pode ter role fora do check ('member','admin').
  if exists (select 1 from public.profiles where role not in ('member', 'admin')) then
    raise exception 'SMOKE FALHOU: existe perfil com role fora de member/admin (BUG-3)';
  end if;

  -- A função viva não pode inserir role='seguidor' (BUG-3) nem usar a
  -- coluna inexistente "aprovado" no insert (BUG-2).
  select pg_get_functiondef(oid) into v_def from pg_proc where proname = 'handle_new_user';
  if v_def ilike '%''seguidor''%' and v_def ilike '%role%' and position('tipo_acesso' in v_def) = 0 then
    raise exception 'SMOKE FALHOU: handle_new_user parece gravar seguidor em role (BUG-3)';
  end if;
  if position('email_confirmado, tipo_acesso, convite_status, approved' in v_def) = 0 then
    raise exception 'SMOKE FALHOU: handle_new_user não insere na coluna approved (BUG-2?)';
  end if;

  raise notice 'SMOKE OK: R-CAD-3 cadastro íntegro (BUG-2/BUG-3 não voltam)';
end $$;

-- ---------- R-CAD-1: sem código = seguidor aprovado, sem numero_membro ----------
do $$
declare p record;
begin
  select * into p from public.profiles where id = '20000000-0000-4000-8000-000000000006';
  if p.tipo_acesso <> 'seguidor' or p.approved <> true or p.numero_membro is not null or p.codigo is not null then
    raise exception 'SMOKE FALHOU: cadastro sem código deveria ser seguidor aprovado sem número (tipo=%, numero=%)', p.tipo_acesso, p.numero_membro;
  end if;
  raise notice 'SMOKE OK: R-CAD-1 seguidor nasce aprovado e sem número D';
end $$;

-- ---------- R-CAD-2: código expirado e esgotado não classificam membro ----------
do $$
declare p record;
begin
  select * into p from public.profiles where id = '20000000-0000-4000-8000-000000000007';
  if p.tipo_acesso <> 'seguidor' or p.convite_status <> 'invalido' then
    raise exception 'SMOKE FALHOU: código expirado classificou membro (% / %)', p.tipo_acesso, p.convite_status;
  end if;
  if (select usos from public.codigos_entrada where codigo = 'QA-EXPIRADO') <> 0 then
    raise exception 'SMOKE FALHOU: código expirado teve uso consumido';
  end if;

  select * into p from public.profiles where id = '20000000-0000-4000-8000-000000000008';
  if p.tipo_acesso <> 'membro' or p.convite_status <> 'valido' then
    raise exception 'SMOKE FALHOU: primeiro uso do QA-1USO deveria ser membro';
  end if;

  select * into p from public.profiles where id = '20000000-0000-4000-8000-000000000009';
  if p.tipo_acesso <> 'seguidor' or p.convite_status <> 'invalido' then
    raise exception 'SMOKE FALHOU: código esgotado classificou membro (% / %)', p.tipo_acesso, p.convite_status;
  end if;

  raise notice 'SMOKE OK: R-CAD-2 código expirado/esgotado não vira membro';
end $$;

-- ---------- R-ID-1 (BUG-4): id_oxide vazio é null, nunca '' ----------
do $$
begin
  if exists (select 1 from public.profiles where id_oxide is not null and btrim(id_oxide) = '') then
    raise exception 'SMOKE FALHOU: existe perfil com id_oxide vazio (BUG-4)';
  end if;
  if exists (select 1 from public.registros_membros where id_oxide is not null and btrim(id_oxide) = '') then
    raise exception 'SMOKE FALHOU: existe ficha com id_oxide vazio (BUG-4)';
  end if;
  if not exists (
    select 1 from pg_indexes
    where indexname = 'registros_id_oxide_unico' and indexdef ilike '%btrim%'
  ) then
    raise exception 'SMOKE FALHOU: índice único de ID das fichas sem predicado btrim (BUG-4)';
  end if;
  raise notice 'SMOKE OK: R-ID-1 nenhum id_oxide vazio; índice protegido (BUG-4)';
end $$;

-- ---------- promoções do cenário ----------
update public.profiles set role = 'admin', approved = true, tipo_acesso = 'membro'
 where id = '20000000-0000-4000-8000-000000000001';

update public.profiles set approved = true,
  patente_id = (select id from public.patentes where nome = 'SARGENTO')
 where id = '20000000-0000-4000-8000-000000000002';

update public.profiles set approved = true,
  patente_id = (select id from public.patentes where nome = 'SOLDADO')
 where id in ('20000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004');

-- Fichas: 910 do QA.A | 911 nome em branco (BUG-6) | 912/913 sem ID (dois null ok)
insert into public.registros_membros (numero, nome, nick_oxide, id_oxide, idade, observacao, status)
values (910, 'QA FICHA', 'QA.A', 'QA-ID-A', 33, 'segredo qa', 'ativo'),
       (911, '   ', '  ', null, null, '', 'saiu'),
       (912, 'QA SEM ID 1', '', null, null, '', 'em_teste'),
       (913, 'QA SEM ID 2', '', null, null, '', 'em_teste'),
       (915, 'QA.LIDER', '', null, null, '', 'ativo')
on conflict (numero) do nothing;

-- ---------- R-REG-2 (BUG-6): nome em branco exibe "A identificar" ----------
do $$
declare v_nome text;
begin
  select coalesce(nullif(btrim(nome), ''), nullif(btrim(nick_oxide), ''), 'A identificar')
    into v_nome from public.registros_membros where numero = 911;
  if v_nome <> 'A identificar' then
    raise exception 'SMOKE FALHOU: ficha com nome em branco exibiu "%" em vez de A identificar (BUG-6)', v_nome;
  end if;
  raise notice 'SMOKE OK: R-REG-2 nome em branco vira A identificar (BUG-6)';
end $$;

-- ---------- R-REG-3: ID de ficha duplicado (case/trim) é bloqueado ----------
do $$
begin
  begin
    insert into public.registros_membros (numero, nome, id_oxide, observacao, status)
    values (914, 'QA DUP', ' qa-id-a ', '', 'em_teste');
    raise exception 'SMOKE FALHOU: ficha com ID duplicado (case/trim) foi aceita';
  exception when unique_violation then
    raise notice 'SMOKE OK: R-REG-3 ID de ficha duplicado bloqueado pelo índice';
  when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-REG-3 ID duplicado bloqueado (%)', sqlerrm;
  end;
end $$;

-- ============================================================
-- Daqui pra baixo: chamadas como usuário logado (role authenticated)
-- ============================================================
set local role authenticated;

-- ---------- R-ENT-3: seguidor e não-aprovado não inserem entrega ----------
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000005","role":"authenticated"}', true);

do $$
begin
  begin
    insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider)
    values ('20000000-0000-4000-8000-000000000005', 10, 0, 0, 'QA.LIDER');
    raise exception 'SMOKE FALHOU: seguidor inseriu entrega via API';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-ENT-3 seguidor não registra entrega (%)', sqlerrm;
  end;
end $$;

-- ---------- R-ENT-1/R-ENT-2 (BUG-5): negativo não; madeira=650 sim ----------
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

do $$
declare
  v_id bigint;
  v_def text;
begin
  begin
    insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider)
    values ('20000000-0000-4000-8000-000000000003', -5, 0, 0, 'QA.LIDER');
    raise exception 'SMOKE FALHOU: valor negativo foi aceito';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-ENT-1 valor negativo bloqueado (%)', sqlerrm;
  end;

  insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider)
  values ('20000000-0000-4000-8000-000000000003', 100, 55, 650, 'QA.LIDER')
  returning id into v_id;
  insert into qa_ids values ('entrega_a', v_id);
  raise notice 'SMOKE OK: R-ENT-2 madeira=650 aceita (BUG-5 não volta)';

  select pg_get_constraintdef(oid) into v_def
  from pg_constraint where conname = 'deliveries_madeira_check';
  if v_def is null or v_def ilike '%300%' then
    raise exception 'SMOKE FALHOU: teto legado de madeira voltou (%)', coalesce(v_def, 'constraint ausente');
  end if;
end $$;

-- ---------- R-APR-1 (BUG-10): soldado não aprova entrega de outro ----------
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000004","role":"authenticated"}', true);

do $$
declare
  v_id bigint := (select v from qa_ids where k = 'entrega_a');
  v_linhas int;
begin
  begin
    update public.deliveries set status = 'aprovada' where id = v_id;
    get diagnostics v_linhas = row_count;
    if v_linhas > 0 then
      raise exception 'SMOKE FALHOU: soldado sem permissão aprovou entrega de outro';
    end if;
    raise notice 'SMOKE OK: R-APR-1 aprovação sem permissão não afetou linhas';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-APR-1 aprovação sem permissão bloqueada (%)', sqlerrm;
  end;

  if (select status from public.deliveries where id = v_id) <> 'pendente' then
    raise exception 'SMOKE FALHOU: entrega mudou de status sem aprovação legítima';
  end if;
end $$;

-- ---------- R-ENT-4: membro não edita entrega alheia nem troca dono/data ----------
do $$
declare
  v_id bigint := (select v from qa_ids where k = 'entrega_a');
  v_linhas int;
begin
  update public.deliveries set gasolina = 999 where id = v_id;
  get diagnostics v_linhas = row_count;
  if v_linhas > 0 or (select gasolina from public.deliveries where id = v_id) <> 100 then
    raise exception 'SMOKE FALHOU: soldado editou entrega de outro membro';
  end if;
  raise notice 'SMOKE OK: R-ENT-4 edição de entrega alheia não afetou linhas';
end $$;

select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

do $$
declare v_id bigint := (select v from qa_ids where k = 'entrega_a');
begin
  begin
    update public.deliveries set user_id = '20000000-0000-4000-8000-000000000004' where id = v_id;
    raise exception 'SMOKE FALHOU: entrega trocou de dono';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-ENT-4 dono da entrega imutável (%)', sqlerrm;
  end;

  begin
    update public.deliveries set created_at = now() - interval '30 days' where id = v_id;
    raise exception 'SMOKE FALHOU: data da entrega foi alterada';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-ENT-4 data da entrega imutável (%)', sqlerrm;
  end;
end $$;

-- ---------- R-ENT-5 (BUG-7): delete confere linhas; aprovada não some ----------
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
update public.deliveries set status = 'aprovada' where id = (select v from qa_ids where k = 'entrega_a');

select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000003","role":"authenticated"}', true);

do $$
declare
  v_id bigint := (select v from qa_ids where k = 'entrega_a');
  v_linhas int;
begin
  delete from public.deliveries where id = v_id;
  get diagnostics v_linhas = row_count;
  if v_linhas <> 0 or not exists (select 1 from public.deliveries where id = v_id) then
    raise exception 'SMOKE FALHOU: delete de entrega aprovada afetou % linha(s) (BUG-7)', v_linhas;
  end if;
  raise notice 'SMOKE OK: R-ENT-5 delete de aprovada afeta 0 linhas e a entrega fica (BUG-7)';
end $$;

-- ---------- R-ID-2: trim ao salvar ID; apagar ID volta pra null ----------
do $$
begin
  perform public.salvar_meu_id_oxide(' QA-ID-A ', true);
  if (select id_oxide from public.profiles where id = '20000000-0000-4000-8000-000000000003') <> 'QA-ID-A' then
    raise exception 'SMOKE FALHOU: salvar ID não aplicou trim';
  end if;

  perform public.salvar_meu_id_oxide('', true);
  if (select id_oxide from public.profiles where id = '20000000-0000-4000-8000-000000000003') is not null then
    raise exception 'SMOKE FALHOU: apagar ID não voltou pra null';
  end if;

  perform public.salvar_meu_id_oxide('QA-ID-A');
  raise notice 'SMOKE OK: R-ID-2 trim no ID e apagar volta pra null';
end $$;

-- ---------- R-REG-1: membro aprovado vê fichas completas; seguidor não ----------
do $$
declare r record;
begin
  select * into r from public.listar_registros() where numero = 910;
  if r.idade <> 33 or r.id_oxide <> 'QA-ID-A' then
    raise exception 'SMOKE FALHOU: membro aprovado não viu a ficha completa (idade=%, id=%)', r.idade, r.id_oxide;
  end if;
  raise notice 'SMOKE OK: R-REG-1 membro aprovado vê registro completo';
end $$;

select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000005","role":"authenticated"}', true);

do $$
declare r record;
begin
  select * into r from public.listar_registros() where numero = 910;
  if r.idade is not null or r.observacao is not null or r.id_oxide <> '•••D-A' then
    raise exception 'SMOKE FALHOU: seguidor viu ficha sem máscara (idade=%, id=%)', r.idade, r.id_oxide;
  end if;
  raise notice 'SMOKE OK: R-REG-1 seguidor continua mascarado';
end $$;

-- ---------- R-REG-4: soldado não edita ficha via API ----------
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000004","role":"authenticated"}', true);

do $$
declare v_linhas int;
begin
  update public.registros_membros set nome = 'HACK' where numero = 910;
  get diagnostics v_linhas = row_count;
  if v_linhas > 0 then
    raise exception 'SMOKE FALHOU: soldado editou ficha do registro';
  end if;
  raise notice 'SMOKE OK: R-REG-4 ficha protegida de edição sem permissão';
end $$;

-- ---------- R-APR-2: reprovar cadastro (delete de perfil) é só do admin ----------
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
declare v_linhas int;
begin
  delete from public.profiles where id = '20000000-0000-4000-8000-000000000009';
  get diagnostics v_linhas = row_count;
  if v_linhas > 0 or not exists (select 1 from public.profiles where id = '20000000-0000-4000-8000-000000000009') then
    raise exception 'SMOKE FALHOU: não-admin excluiu perfil (reprovar cadastro)';
  end if;
  raise notice 'SMOKE OK: R-APR-2 excluir perfil continua só do admin';
end $$;

-- ---------- R-META-1: soldado não salva meta nem dia sem farm ----------
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000004","role":"authenticated"}', true);

do $$
begin
  begin
    insert into public.weekly_goals (week_start, gasolina, sulfur, madeira)
    values (date '2099-01-04', 1, 1, 1);
    raise exception 'SMOKE FALHOU: soldado inseriu meta semanal';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-META-1 meta protegida (%)', sqlerrm;
  end;

  begin
    insert into public.dias_sem_farm (data, motivo) values (date '2099-01-05', 'QA');
    raise exception 'SMOKE FALHOU: soldado marcou dia sem farm';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-META-1 dia sem farm protegido (%)', sqlerrm;
  end;
end $$;

-- ---------- R-ADM-2 (BUG-10): codigo manual e escrita alheia bloqueados ----------
do $$
declare v_linhas int;
begin
  begin
    update public.profiles set codigo = 'D-999' where id = '20000000-0000-4000-8000-000000000003';
    get diagnostics v_linhas = row_count;
    if v_linhas > 0 then
      raise exception 'SMOKE FALHOU: codigo foi digitado à mão';
    end if;
    raise notice 'SMOKE OK: R-ADM-2 codigo manual não afetou linhas';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-ADM-2 codigo derivado protegido (%)', sqlerrm;
  end;

  begin
    update public.profiles set display_name = 'HACK' where id = '20000000-0000-4000-8000-000000000003';
    if (select display_name from public.profiles where id = '20000000-0000-4000-8000-000000000003') = 'HACK' then
      raise exception 'SMOKE FALHOU: perfil alheio foi alterado';
    end if;
    raise notice 'SMOKE OK: R-ADM-2 perfil alheio intacto';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-ADM-2 escrita em perfil alheio bloqueada (%)', sqlerrm;
  end;
end $$;

-- ---------- R-SEM-1 (BUG-8): pendente antiga aparece na fila do Comando ----------
reset role;
select set_config('request.jwt.claims', '', true);

-- Entrega de 10 dias atrás, pendente (contexto interno mantém a data).
do $$
declare v_id bigint;
begin
  insert into public.deliveries (user_id, gasolina, sulfur, madeira, lider, status, created_at)
  values ('20000000-0000-4000-8000-000000000003', 40, 0, 0, 'QA.LIDER', 'pendente', now() - interval '10 days')
  returning id into v_id;
  insert into qa_ids values ('entrega_antiga', v_id);
end $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
declare
  v_id bigint := (select v from qa_ids where k = 'entrega_antiga');
  v_inicio timestamptz;
begin
  -- Domingo civil de Fortaleza (meia-noite local = 03:00 UTC), igual ao app.js.
  v_inicio := (((now() at time zone 'America/Fortaleza')::date
                 - extract(dow from (now() at time zone 'America/Fortaleza')::date)::int)::timestamp
                at time zone 'America/Fortaleza');

  -- Consulta da semana atual (carregarEntregas): a antiga NÃO entra.
  if exists (
    select 1 from public.deliveries
    where id = v_id and created_at >= v_inicio and created_at < v_inicio + interval '7 days'
  ) then
    raise exception 'SMOKE FALHOU: entrega de 10 dias atrás caiu na semana atual';
  end if;

  -- Consulta de pendentes antigas (carregarPendentesAntigas): ela TEM que aparecer.
  if not exists (
    select 1 from public.deliveries
    where id = v_id and status = 'pendente' and created_at < v_inicio
  ) then
    raise exception 'SMOKE FALHOU: pendente de semana anterior sumiu da fila (BUG-8)';
  end if;

  -- E o Comando consegue aprová-la mesmo sendo de semana passada.
  update public.deliveries set status = 'aprovada' where id = v_id;
  if (select status from public.deliveries where id = v_id) <> 'aprovada' then
    raise exception 'SMOKE FALHOU: pendente antiga não pôde ser aprovada';
  end if;

  raise notice 'SMOKE OK: R-SEM-1 pendente antiga visível e aprovável (BUG-8)';
end $$;

-- ---------- R-ADM-1 (BUG-10): último admin não se rebaixa pelo role ----------
reset role;
select set_config('request.jwt.claims', '', true);
update public.profiles set role = 'member'
 where role = 'admin' and id <> '20000000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

do $$
begin
  begin
    update public.profiles set role = 'member' where id = '20000000-0000-4000-8000-000000000001';
    raise exception 'SMOKE FALHOU: último admin se rebaixou pelo role';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-ADM-1 último admin não se rebaixa (%)', sqlerrm;
  end;

  -- ACHADO QA: a guarda do último admin é BEFORE UPDATE; apagar o próprio
  -- perfil (policy permite admin) não passa por ela. Se este assert falhar,
  -- falta uma guarda BEFORE DELETE em profiles (ver qa-matriz-testes.md §11).
  begin
    delete from public.profiles where id = '20000000-0000-4000-8000-000000000001';
    if not exists (select 1 from public.profiles where id = '20000000-0000-4000-8000-000000000001') then
      raise exception 'SMOKE FALHOU: último admin apagou o próprio perfil — falta guarda BEFORE DELETE em profiles';
    end if;
    raise notice 'SMOKE OK: R-ADM-1 último admin não some por delete direto';
  exception when others then
    if sqlerrm like 'SMOKE FALHOU%' then raise; end if;
    raise notice 'SMOKE OK: R-ADM-1 delete do último admin bloqueado (%)', sqlerrm;
  end;
end $$;

reset role;

select 'SMOKE V30 REGRESSÃO OK — BUG-2..BUG-10 cobertos (rollback a seguir)' as resultado;

rollback;
