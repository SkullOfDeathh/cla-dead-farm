-- ============================================================
-- DEAD FARM v36 — seguidor não vê nada (regra do dono,
-- 2026-12-19: "seguidor não deve ver Ranking" / "não deve
-- ver nada ainda" / abre na aba inicial vazia). Ranking e
-- registro oficial só para membro aprovado e admin.
-- Assinaturas idênticas às vigentes (ranking da Semana 1;
-- listar_registros SETOF da v29) — só o corpo ganha a trava.
-- DROP antes do CREATE pra não tropeçar em tipo de retorno.
-- ============================================================

drop function if exists public.ranking_semana(timestamptz, timestamptz);
create function public.ranking_semana(inicio timestamptz, fim timestamptz)
returns table (user_id uuid, display_name text, codigo text, patente text, cargo text, gasolina bigint, sulfur bigint, madeira bigint)
language sql
security definer
set search_path = public
stable
as $$
  select p.id,
         p.display_name,
         p.codigo,
         coalesce(pa.nome, p.cargo),
         coalesce(pa.nome, p.cargo),
         coalesce(sum(d.gasolina) filter (where d.status = 'aprovada'), 0),
         coalesce(sum(d.sulfur) filter (where d.status = 'aprovada'), 0),
         coalesce(sum(d.madeira) filter (where d.status = 'aprovada'), 0)
  from public.profiles p
  left join public.patentes pa on pa.id = p.patente_id
  left join public.deliveries d
    on d.user_id = p.id and d.created_at >= inicio and d.created_at < fim
  where p.approved = true
    and coalesce(p.role, 'member') <> 'admin'
    and (public.is_membro_aprovado() or public.is_admin())
  group by p.id, p.display_name, p.codigo, pa.nome, p.cargo;
$$;

revoke all on function public.ranking_semana(timestamptz, timestamptz) from public, anon;
grant execute on function public.ranking_semana(timestamptz, timestamptz) to authenticated;

drop function if exists public.listar_registros();
create function public.listar_registros()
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
  -- Seguidor não vê o registro (nem mascarado).
  if not acesso_total then
    return;
  end if;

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

select 'v36 seguidor sem acesso aplicado' as resultado;
