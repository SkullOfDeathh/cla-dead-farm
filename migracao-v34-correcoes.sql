-- ============================================================
-- DEAD FARM v34 — correções pós-teste v29 (2026-12-19)
-- 1) Seguidor entra direto: handle_new_user reaplicado (seguidor
--    nasce approved=true) + libera seguidores já existentes.
-- 2) salvar_meu_id_oxide: ficha sem dono com o mesmo ID não é
--    conflito — o membro reivindica e o numero_membro sincroniza
--    com o número da ficha.
-- 3) guard_profiles_colunas: exceção de sincronia do
--    numero_membro quando existe ficha com esse número e o
--    mesmo ID no Oxide do perfil.
-- Idempotente: pode rodar de novo sem efeito colateral.
-- ============================================================

-- 1) handle_new_user (fiel ao arquivo v29) --------------------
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

-- Seguidores já criados entram direto (só a confirmação de
-- e-mail segura a entrada, tratada no front).
update public.profiles
   set approved = true
 where tipo_acesso = 'seguidor'
   and approved = false;

-- 2) salvar_meu_id_oxide com reivindicação de ficha -----------
create or replace function public.salvar_meu_id_oxide(p_id_oxide text, p_confirmar boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_novo text := nullif(btrim(coalesce(p_id_oxide, '')), '');
  v_atual text;
  v_numero_atual int;
  v_vinculado boolean := false;
  v_ficha_numero int;
begin
  if auth.uid() is null then
    raise exception 'nao autenticado';
  end if;

  if v_novo is not null and v_novo !~ '^[A-Za-z0-9-]{3,40}$' then
    raise exception 'formato: o ID no Oxide deve ter de 3 a 40 caracteres, só letras, números e hífen.';
  end if;

  select id_oxide, numero_membro into v_atual, v_numero_atual
    from public.profiles where id = auth.uid();
  if not found then
    raise exception 'perfil não encontrado';
  end if;

  if lower(coalesce(v_novo, '')) = lower(coalesce(v_atual, '')) then
    update public.profiles set id_conflito = false where id = auth.uid();
    return;
  end if;

  -- O ID atual está ligado à ficha deste membro (mesmo número)?
  if v_atual is not null then
    v_vinculado := exists (
      select 1 from public.registros_membros
      where id_oxide is not null and btrim(id_oxide) <> ''
        and lower(btrim(id_oxide)) = lower(btrim(v_atual))
        and numero is not distinct from v_numero_atual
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

  -- Ficha sem dono com o mesmo ID: reivindica e sincroniza o número.
  if v_novo is not null then
    select numero into v_ficha_numero
      from public.registros_membros
     where id_oxide is not null and btrim(id_oxide) <> ''
       and lower(btrim(id_oxide)) = lower(v_novo)
     limit 1;
  end if;

  begin
    update public.profiles
       set id_oxide = v_novo,
           id_conflito = false,
           numero_membro = case
             when v_ficha_numero is not null then v_ficha_numero
             else numero_membro
           end,
           id_alterado_em = case when v_vinculado then now() else id_alterado_em end
     where id = auth.uid();
  exception when unique_violation then
    raise exception 'id_duplicado: já existe uma conta com esse ID no Oxide. Confira os números.';
  end;
end;
$$;

revoke all on function public.salvar_meu_id_oxide(text, boolean) from public, anon;
grant execute on function public.salvar_meu_id_oxide(text, boolean) to authenticated;

-- 3) guard_profiles_colunas com exceção de sincronia ----------
create or replace function public.guard_profiles_colunas()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  eu_admin boolean := public.is_admin();
  outros_admins int;
  sincronia_ficha boolean := false;
begin
  if auth.uid() is null then
    return new;
  end if;

  if old.role = 'admin' and old.approved
     and (new.role is distinct from 'admin' or new.approved is distinct from true) then
    select count(*) into outros_admins
    from public.profiles
    where role = 'admin' and approved and id <> old.id;
    if outros_admins = 0 then
      raise exception 'Não dá pra rebaixar o último admin aprovado do clã. Promova outro admin antes.';
    end if;
  end if;

  if new.role is distinct from old.role and not eu_admin then
    raise exception 'Somente o admin pode alterar o papel (role) de uma conta.';
  end if;

  if auth.uid() = old.id and not eu_admin then
    if new.approved is distinct from old.approved
       or new.tipo_acesso is distinct from old.tipo_acesso
       or new.patente_id is distinct from old.patente_id then
      raise exception 'Você não pode alterar a sua própria aprovação, tipo de acesso ou patente. Peça ao Comando.';
    end if;
  end if;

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

  -- Sincronia com a ficha: numero_membro pode assumir o número da
  -- ficha que tem o mesmo ID no Oxide deste perfil (reivindicação).
  if new.numero_membro is distinct from old.numero_membro
     and new.numero_membro is not null
     and new.id_oxide is not null then
    sincronia_ficha := exists (
      select 1 from public.registros_membros
      where numero = new.numero_membro
        and id_oxide is not null and btrim(id_oxide) <> ''
        and lower(btrim(id_oxide)) = lower(btrim(new.id_oxide))
    );
  end if;

  if new.numero_membro is distinct from old.numero_membro then
    if not (old.numero_membro is null and new.approved = true)
       and not (new.role = 'admin' and new.numero_membro is null)
       and not sincronia_ficha then
      raise exception 'O número oficial do membro (D-001) não pode ser alterado por aqui.';
    end if;
  end if;

  if new.codigo is distinct from old.codigo then
    if new.codigo is distinct from public.codigo_membro(new.numero_membro) then
      raise exception 'O código do membro é gerado pelo número oficial e não pode ser digitado à mão.';
    end if;
  end if;

  return new;
end;
$$;

select 'v34 correcoes aplicadas' as resultado;
