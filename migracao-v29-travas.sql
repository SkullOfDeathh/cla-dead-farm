-- ============================================================
-- DEAD FARM (DF) — v29: travas de banco (debate 5 agentes, itens 2, 4 e 12)
-- ------------------------------------------------------------
-- A tela não é barreira de segurança: quem está logado pode chamar a API
-- direto. Esta migração faz o BANCO garantir o que a tela promete:
--   1) ninguém escala privilégio mexendo em colunas de profiles;
--   2) patente_permissoes não vira atalho pra virar "dono" do sistema;
--   3) entrega nasce pendente, edição volta pra análise, decisão exige
--      permissão e outra pessoa;
--   4) cadastro não quebra por ID duplicado e o código de entrada é
--      consumido de forma atômica;
--   5) seguidor não recebe idade/observação/ID completo das fichas.
-- Idempotente: pode rodar de novo sem duplicar nada.
-- Contexto interno (SQL Editor, triggers de sincronização) roda com
-- auth.uid() nulo e continua funcionando — as guardas só valem pra
-- chamadas de usuário logado via API.
-- ============================================================

-- ---------- 0) colunas novas do cadastro/ID ----------
-- Normaliza ID vazio pra null (string vazia não é ID; sem isso o índice único quebra)
update public.registros_membros set id_oxide = null where btrim(coalesce(id_oxide, '')) = '';
update public.profiles set id_oxide = null where btrim(coalesce(id_oxide, '')) = '';
alter table public.profiles add column if not exists id_conflito boolean not null default false;
alter table public.profiles add column if not exists id_alterado_em timestamptz;

-- Reafirma colunas de deliveries (idempotente; mantém o snapshot do verificar.py completo)
alter table public.deliveries add column if not exists status text not null default 'pendente';
alter table public.deliveries add column if not exists observacao text;

-- ============================================================
-- 1) GUARDA DE COLUNAS EM profiles
-- RLS protege LINHA, não COLUNA: quem pode atualizar perfis podia
-- mudar qualquer coluna (inclusive o próprio role pra 'admin').
-- ============================================================

create or replace function public.guard_profiles_colunas()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  eu_admin boolean := public.is_admin();
  outros_admins int;
begin
  -- Contexto interno (SQL Editor / manutenção): sem JWT, sem guarda.
  if auth.uid() is null then
    return new;
  end if;

  -- Último admin aprovado não pode ser rebaixado nem desaprovado,
  -- nem por ele mesmo (senão o clã fica sem ninguém pra aprovar).
  if old.role = 'admin' and old.approved
     and (new.role is distinct from 'admin' or new.approved is distinct from true) then
    select count(*) into outros_admins
    from public.profiles
    where role = 'admin' and approved and id <> old.id;
    if outros_admins = 0 then
      raise exception 'Não dá pra rebaixar o último admin aprovado do clã. Promova outro admin antes.';
    end if;
  end if;

  -- role só muda pela mão de um admin.
  if new.role is distinct from old.role and not eu_admin then
    raise exception 'Somente o admin pode alterar o papel (role) de uma conta.';
  end if;

  -- Ninguém mexe no próprio approved/tipo_acesso/patente_id (admin é isento).
  if auth.uid() = old.id and not eu_admin then
    if new.approved is distinct from old.approved
       or new.tipo_acesso is distinct from old.tipo_acesso
       or new.patente_id is distinct from old.patente_id then
      raise exception 'Você não pode alterar a sua própria aprovação, tipo de acesso ou patente. Peça ao Comando.';
    end if;
  end if;

  -- Conceder patente com permissão crítica é decisão só do admin.
  if new.patente_id is distinct from old.patente_id
     and new.patente_id is not null
     and not eu_admin
     and exists (
       select 1 from public.patente_permissoes pp
       where pp.patente_id = new.patente_id
         and pp.permitido = true
         and pp.permissao_chave in ('permissoes_gerenciar', 'patentes_gerenciar', 'membros_gerenciar')
     ) then
    raise exception 'Somente o admin pode conceder uma patente com permissões críticas de gerenciamento.';
  end if;

  -- numero_membro: imutável depois de atribuído. A atribuição inicial
  -- (trigger interno, na aprovação) continua permitida, assim como a
  -- limpeza do número quando a conta vira admin (admin não tem número).
  if new.numero_membro is distinct from old.numero_membro then
    if not (old.numero_membro is null and new.approved = true)
       and not (new.role = 'admin' and new.numero_membro is null) then
      raise exception 'O número oficial do membro (D-001) não pode ser alterado por aqui.';
    end if;
  end if;

  -- codigo: só pode ser o derivado do número (D-###), nunca texto livre.
  if new.codigo is distinct from old.codigo then
    if new.codigo is distinct from public.codigo_membro(new.numero_membro) then
      raise exception 'O código do membro é gerado pelo número oficial e não pode ser digitado à mão.';
    end if;
  end if;

  return new;
end;
$$;

-- O nome vem depois de trg_codigo_membro na ordem alfabética: o trigger
-- interno atribui numero/codigo primeiro, e a guarda confere o resultado.
drop trigger if exists trg_v29_guard_profiles on public.profiles;
create trigger trg_v29_guard_profiles
  before update on public.profiles
  for each row execute function public.guard_profiles_colunas();

-- Excluir perfil (reprovar cadastro) volta a ser só do admin:
-- quem gerencia membros não apaga mais a conta de ninguém (nem a do admin).
drop policy if exists "perfis: excluir" on public.profiles;
drop policy if exists "profiles: admin exclui" on public.profiles;
create policy "perfis: excluir" on public.profiles
  for delete to authenticated
  using (public.is_admin());

-- ============================================================
-- 2) GUARDA EM patente_permissoes
-- Quem gerencia permissões não edita a própria patente, não liga
-- chaves críticas e não desmonta patente que gerencia permissões.
-- ============================================================

create or replace function public.guard_patente_permissoes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  minha_patente uuid;
  alvo_patente uuid;
  alvo_chave text;
  alvo_permitido boolean;
begin
  if auth.uid() is null or public.is_admin() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  select patente_id into minha_patente from public.profiles where id = auth.uid();

  if tg_op = 'DELETE' then
    alvo_patente := old.patente_id;
    alvo_chave := old.permissao_chave;
    alvo_permitido := false;
  else
    alvo_patente := new.patente_id;
    alvo_chave := new.permissao_chave;
    alvo_permitido := new.permitido;
  end if;

  -- Não edita a própria patente (nem move linha pra dentro/fora dela).
  if alvo_patente is not distinct from minha_patente
     or (tg_op = 'UPDATE' and old.patente_id is not distinct from minha_patente) then
    raise exception 'Você não pode alterar as permissões da sua própria patente.';
  end if;

  -- Não liga chave crítica em patente nenhuma.
  if alvo_permitido = true
     and alvo_chave in ('permissoes_gerenciar', 'patentes_gerenciar', 'membros_gerenciar') then
    raise exception 'Somente o admin pode ligar permissões críticas de gerenciamento.';
  end if;

  -- Não desmonta patente que gerencia permissões (ex.: COMANDO).
  if exists (
    select 1 from public.patente_permissoes pp
    where pp.patente_id = alvo_patente
      and pp.permissao_chave = 'permissoes_gerenciar'
      and pp.permitido = true
  ) then
    raise exception 'Somente o admin pode alterar uma patente que gerencia permissões.';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists trg_v29_guard_patente_permissoes on public.patente_permissoes;
create trigger trg_v29_guard_patente_permissoes
  before insert or update or delete on public.patente_permissoes
  for each row execute function public.guard_patente_permissoes();

-- ============================================================
-- 3) ENTREGAS ÍNTEGRAS
-- Nasce pendente, edição volta pra análise, decisão exige permissão
-- e outra pessoa. O dono só apaga entrega ainda não aprovada.
-- ============================================================

-- Teto por recurso (valor absurdo é erro de digitação ou abuso).
-- Remove tetos legados por recurso (ex.: madeira <= 300) que conflitam com entregas reais antigas
alter table public.deliveries drop constraint if exists deliveries_gasolina_check;
alter table public.deliveries add constraint deliveries_gasolina_check check (gasolina >= 0);
alter table public.deliveries drop constraint if exists deliveries_sulfur_check;
alter table public.deliveries add constraint deliveries_sulfur_check check (sulfur >= 0);
alter table public.deliveries drop constraint if exists deliveries_madeira_check;
alter table public.deliveries add constraint deliveries_madeira_check check (madeira >= 0);
alter table public.deliveries drop constraint if exists deliveries_teto_check;
alter table public.deliveries add constraint deliveries_teto_check
  check (gasolina <= 100000 and sulfur <= 100000 and madeira <= 100000);

-- Valida o Comando que recebeu: tem que existir em lideres.
create or replace function public.validar_lider_entrega(p_lider text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_lider is null or btrim(p_lider) = '' then
    raise exception 'Selecione pra qual Comando você entregou.';
  end if;
  if not exists (select 1 from public.lideres where nome = p_lider) then
    raise exception 'O Comando informado não está cadastrado. Escolha um oficial da lista.';
  end if;
end;
$$;

-- INSERT: pra não-admin, a entrega nasce pendente, agora, do próprio dono.
create or replace function public.entrega_nasce_pendente()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new; -- contexto interno
  end if;

  perform public.validar_lider_entrega(new.lider);

  if not public.is_admin() then
    new.status := 'pendente';
    new.created_at := now();
    new.user_id := auth.uid();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_v29_entrega_insert on public.deliveries;
create trigger trg_v29_entrega_insert
  before insert on public.deliveries
  for each row execute function public.entrega_nasce_pendente();

-- UPDATE: substitui a função do trigger existente (trg_entrega_editada).
-- Edição de conteúdo volta pra pendente; mudança só de status é decisão
-- e exige farm_aprovar_entregas sobre entrega de OUTRO membro.
create or replace function public.entrega_editada_pendente()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  mudou_conteudo boolean;
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  -- Dono e data são imutáveis pra não-admin.
  if new.user_id is distinct from old.user_id then
    raise exception 'A entrega não pode trocar de dono.';
  end if;
  if new.created_at is distinct from old.created_at then
    raise exception 'A data da entrega não pode ser alterada.';
  end if;

  mudou_conteudo :=
       new.gasolina  is distinct from old.gasolina
    or new.sulfur    is distinct from old.sulfur
    or new.madeira   is distinct from old.madeira
    or new.lider     is distinct from old.lider
    or new.cargo     is distinct from old.cargo
    or new.observacao is distinct from old.observacao;

  if mudou_conteudo then
    -- Editou: volta pra análise do Comando (mesmo quem aprova edita assim).
    perform public.validar_lider_entrega(new.lider);
    new.status := 'pendente';
  elsif new.status is distinct from old.status then
    -- Decisão (aprovar/rejeitar): exige permissão e entrega de outro membro.
    if not public.tem_permissao('farm_aprovar_entregas') then
      raise exception 'Você não tem permissão para aprovar ou rejeitar entregas.';
    end if;
    if old.user_id = auth.uid() then
      raise exception 'Você não pode aprovar ou rejeitar a sua própria entrega. Peça a outro Comando.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_entrega_editada on public.deliveries;
create trigger trg_entrega_editada
  before update on public.deliveries
  for each row execute function public.entrega_editada_pendente();

-- DELETE: o dono só apaga entrega pendente ou rejeitada (aprovada já
-- contou pra meta — some do histórico só pela mão do Comando).
drop policy if exists "entregas: excluir" on public.deliveries;
drop policy if exists "entregas: excluir propria ou admin" on public.deliveries;
create policy "entregas: excluir" on public.deliveries
  for delete to authenticated
  using (
    public.is_admin()
    or public.tem_permissao('farm_aprovar_entregas')
    or (user_id = auth.uid() and status in ('pendente', 'rejeitada'))
  );

-- ============================================================
-- 4) CADASTRO E ID ÍNTEGROS
-- Código consumido atomicamente; ID duplicado não derruba o cadastro;
-- troca de ID livre até vincular à ficha, depois exige confirmação.
-- ============================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  codigo_informado text := upper(nullif(trim(coalesce(new.raw_user_meta_data ->> 'codigo_entrada', '')), ''));
  convite_id uuid;
  tipo text := 'seguidor';
  status_convite text := 'sem_codigo';
  aprovado boolean := true;
  v_id text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'id_oxide', '')), '');
  v_conflito boolean := false;
begin
  -- Consumo atômico do código: um único UPDATE decide quem pegou o uso.
  if codigo_informado is not null then
    update public.codigos_entrada
       set usos = usos + 1
     where codigo = codigo_informado
       and ativo = true
       and (expira_em is null or expira_em > now())
       and (usos_max is null or usos < usos_max)
    returning id into convite_id;

    if convite_id is not null then
      tipo := 'membro';
      status_convite := 'valido';
      aprovado := false;
    else
      status_convite := 'invalido';
    end if;
  end if;

  -- ID informado: formato inválido ou já ocupado não derruba o cadastro.
  -- O perfil nasce sem ID e marcado com id_conflito pra tela avisar.
  if v_id is not null then
    if v_id !~ '^[A-Za-z0-9-]{3,40}$' then
      v_id := null;
      v_conflito := true;
    elsif exists (
      select 1 from public.profiles
      where id_oxide is not null and lower(btrim(id_oxide)) = lower(v_id)
    ) then
      v_id := null;
      v_conflito := true;
    end if;
  end if;

  begin
    insert into public.profiles (id, display_name, email_confirmado, tipo_acesso, convite_status, approved, id_oxide, id_conflito)
    values (
      new.id,
      coalesce(
        nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
        split_part(new.email, '@', 1)
      ),
      new.email_confirmed_at is not null,
      tipo,
      status_convite,
      aprovado,
      v_id,
      v_conflito
    )
    on conflict (id) do nothing;
  exception when unique_violation then
    -- Corrida no índice único do ID: cria o perfil sem ID, com conflito marcado.
    insert into public.profiles (id, display_name, email_confirmado, tipo_acesso, convite_status, approved, id_oxide, id_conflito)
    values (
      new.id,
      coalesce(
        nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
        split_part(new.email, '@', 1)
      ),
      new.email_confirmed_at is not null,
      tipo,
      status_convite,
      aprovado,
      null,
      true
    )
    on conflict (id) do nothing;
  end;

  return new;
end;
$$;

-- Salvar o próprio ID: livre enquanto não casa com ficha (corrigir
-- digitação); vinculado, exige confirmação (p_confirmar = true no 2º toque).
drop function if exists public.salvar_meu_id_oxide(text);
create or replace function public.salvar_meu_id_oxide(p_id_oxide text, p_confirmar boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_novo text := nullif(btrim(coalesce(p_id_oxide, '')), '');
  v_atual text;
  v_vinculado boolean := false;
begin
  if auth.uid() is null then
    raise exception 'nao autenticado';
  end if;

  if v_novo is not null and v_novo !~ '^[A-Za-z0-9-]{3,40}$' then
    raise exception 'formato: o ID no Oxide deve ter de 3 a 40 caracteres, só letras, números e hífen.';
  end if;

  select id_oxide into v_atual from public.profiles where id = auth.uid();
  if not found then
    raise exception 'perfil não encontrado';
  end if;

  -- Mesmo ID de novo: só limpa o conflito e confirma o salvamento.
  if lower(coalesce(v_novo, '')) = lower(coalesce(v_atual, '')) then
    update public.profiles set id_conflito = false where id = auth.uid();
    return;
  end if;

  -- O ID atual já está ligado a uma ficha do registro oficial?
  if v_atual is not null then
    v_vinculado := exists (
      select 1 from public.registros_membros
      where id_oxide is not null and btrim(id_oxide) <> ''
        and lower(btrim(id_oxide)) = lower(btrim(v_atual))
    );
  end if;

  if v_vinculado and not coalesce(p_confirmar, false) then
    raise exception 'id_vinculado: este ID já está ligado à sua ficha. Trocar desliga a ficha desta conta.';
  end if;

  if v_novo is not null and exists (
    select 1 from public.profiles
    where id <> auth.uid()
      and id_oxide is not null
      and lower(btrim(id_oxide)) = lower(v_novo)
  ) then
    raise exception 'id_duplicado: já existe uma conta com esse ID no Oxide. Confira os números.';
  end if;

  begin
    update public.profiles
       set id_oxide = v_novo,
           id_conflito = false,
           id_alterado_em = case when v_vinculado then now() else id_alterado_em end
     where id = auth.uid();
  exception when unique_violation then
    raise exception 'id_duplicado: já existe uma conta com esse ID no Oxide. Confira os números.';
  end;
end;
$$;

revoke all on function public.salvar_meu_id_oxide(text, boolean) from public, anon;
grant execute on function public.salvar_meu_id_oxide(text, boolean) to authenticated;

-- ============================================================
-- 5) MÁSCARA DO REGISTRO PARA SEGUIDOR
-- Seguidor é cadastro aberto na internet: não recebe idade, observação
-- nem ID completo das fichas dos outros. A própria ficha vem completa.
-- ============================================================

create or replace function public.listar_registros()
returns setof public.registros_membros
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  r public.registros_membros%rowtype;
  acesso_total boolean := public.is_admin() or public.is_membro_aprovado();
  meu_id text;
  completa boolean;
begin
  select id_oxide into meu_id from public.profiles where id = auth.uid();

  for r in select * from public.registros_membros order by numero loop
    completa := acesso_total
      or (meu_id is not null and btrim(coalesce(r.id_oxide, '')) <> ''
          and lower(btrim(r.id_oxide)) = lower(btrim(meu_id)));

    if not completa then
      r.idade := null;
      r.observacao := null;
      if btrim(coalesce(r.id_oxide, '')) <> '' then
        r.id_oxide := '•••' || right(btrim(r.id_oxide), 3);
      end if;
    end if;

    return next r;
  end loop;
end;
$$;

revoke all on function public.listar_registros() from public, anon;
grant execute on function public.listar_registros() to authenticated;

-- Leitura direta da tabela: só membro aprovado (e admin).
-- Seguidor lê pela RPC acima; o realtime do registro para de entregar
-- linhas completas a seguidor (ele atualiza ao recarregar — aceitável).
drop policy if exists "registros: leitura" on public.registros_membros;
create policy "registros: leitura" on public.registros_membros
  for select to authenticated
  using (public.is_membro_aprovado() or public.is_admin());

-- ---------- verificação ----------
select 'v29 travas aplicadas' as resultado,
       (select count(*) from pg_trigger where tgname in ('trg_v29_guard_profiles','trg_v29_guard_patente_permissoes','trg_v29_entrega_insert','trg_entrega_editada')) as triggers,
       (select count(*) from pg_proc where proname in ('guard_profiles_colunas','guard_patente_permissoes','entrega_nasce_pendente','listar_registros')) as funcoes;
