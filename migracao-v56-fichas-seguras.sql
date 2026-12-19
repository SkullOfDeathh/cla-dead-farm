-- ============================================================
-- DEAD FARM v56 — fichas seguras (Pacote 0, S1-RPC)
-- Problema: listar_registros tratava todo membro aprovado como
-- acesso total (is_membro_aprovado), então qualquer membro via
-- idade, ID no Oxide, nível, data e observação de todas as
-- fichas — e a leitura direta da tabela permitia o mesmo.
-- Agora:
--   * admin ou membros_gerenciar: ficha completa;
--   * membro comum: a própria ficha completa (casada pelo ID
--     no Oxide) e dos outros só o público (código, nick,
--     patente, status) — sem idade, ID, nível, data,
--     observação nem profile_id; reprovados nem aparecem;
--   * seguidor: nenhuma linha.
-- A coluna nova `completa` diz ao front o que é ficha pública
-- (campo mascarado não é campo faltando).
-- Leitura direta da tabela: só admin/membros_gerenciar.
-- Escrita continua como estava (gerenciar + membros_patentes).
-- ============================================================

drop function if exists public.listar_registros();
create function public.listar_registros()
returns table (
  id uuid,
  numero int,
  codigo text,
  nome text,
  patente_id uuid,
  status text,
  profile_id uuid,
  observacao text,
  created_at timestamptz,
  updated_at timestamptz,
  idade int,
  nick_oxide text,
  id_oxide text,
  nivel_oxide text,
  data_registro date,
  completa boolean
)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  r public.registros_membros%rowtype;
  acesso_total boolean := public.is_admin() or public.tem_permissao('membros_gerenciar');
  meu_id text;
  propria boolean;
begin
  -- Seguidor (e quem não é membro aprovado) não recebe nada.
  if not acesso_total and not public.is_membro_aprovado() then
    return;
  end if;

  select p.id_oxide into meu_id from public.profiles p where p.id = auth.uid();

  for r in select * from public.registros_membros order by numero loop
    propria := meu_id is not null and btrim(coalesce(r.id_oxide, '')) <> ''
      and lower(btrim(r.id_oxide)) = lower(btrim(meu_id));

    if acesso_total or propria then
      return query select r.id, r.numero, r.codigo, r.nome, r.patente_id, r.status,
        r.profile_id, r.observacao, r.created_at, r.updated_at, r.idade,
        r.nick_oxide, r.id_oxide, r.nivel_oxide, r.data_registro, true;
    else
      -- Reprovado não aparece pra membro comum.
      if r.status = 'reprovado' then
        continue;
      end if;
      return query select r.id, r.numero, r.codigo,
        coalesce(nullif(btrim(r.nick_oxide), ''), r.nome),
        r.patente_id, r.status,
        null::uuid, null::text, r.created_at, r.updated_at, null::int,
        r.nick_oxide, null::text, null::text, null::date, false;
    end if;
  end loop;
end;
$$;

revoke all on function public.listar_registros() from public, anon;
grant execute on function public.listar_registros() to authenticated;

-- Leitura direta da tabela: só quem gerencia fichas.
-- Membro comum lê pela RPC acima (security definer).
-- Efeito colateral aceito: o realtime de registros_membros
-- para de entregar eventos a membro comum (ele atualiza no
-- próximo carregamento; ficha alheia muda raramente).
drop policy if exists "registros: leitura" on public.registros_membros;
create policy "registros: leitura" on public.registros_membros
  for select to authenticated
  using (public.is_admin() or public.tem_permissao('membros_gerenciar'));

-- Escrita: mesmo alcance de antes, agora em políticas próprias
-- (a antiga era FOR ALL e liberava leitura junto).
drop policy if exists "registros: gerenciar" on public.registros_membros;
drop policy if exists "registros: inserir" on public.registros_membros;
create policy "registros: inserir" on public.registros_membros
  for insert to authenticated
  with check (public.is_admin() or public.tem_permissao('membros_gerenciar') or public.tem_permissao('membros_patentes'));
drop policy if exists "registros: atualizar" on public.registros_membros;
create policy "registros: atualizar" on public.registros_membros
  for update to authenticated
  using (public.is_admin() or public.tem_permissao('membros_gerenciar') or public.tem_permissao('membros_patentes'))
  with check (public.is_admin() or public.tem_permissao('membros_gerenciar') or public.tem_permissao('membros_patentes'));
drop policy if exists "registros: excluir" on public.registros_membros;
create policy "registros: excluir" on public.registros_membros
  for delete to authenticated
  using (public.is_admin() or public.tem_permissao('membros_gerenciar') or public.tem_permissao('membros_patentes'));

select 'v56 fichas seguras aplicada' as resultado,
       (select count(*) from pg_proc where proname = 'listar_registros') as funcao_listar_registros;
