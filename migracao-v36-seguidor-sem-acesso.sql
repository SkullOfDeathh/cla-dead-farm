-- ============================================================
-- DEAD FARM v36 — seguidor não vê nada (regra do dono,
-- 2026-12-19: "seguidor não deve ver Ranking" / "não deve
-- ver nada ainda"). Ranking e registro oficial só para
-- membro aprovado e admin. Seguidor só vê a tela de boas-
-- vindas pedindo o código de membro ao Comando.
-- ============================================================

create or replace function public.ranking_semana(inicio timestamptz, fim timestamptz)
returns table (user_id uuid, display_name text, cargo text, gasolina bigint, sulfur bigint, madeira bigint)
language sql
security definer
set search_path = public
as $$
  select p.id,
         p.display_name,
         p.cargo,
         coalesce(sum(d.gasolina), 0)::bigint,
         coalesce(sum(d.sulfur), 0)::bigint,
         coalesce(sum(d.madeira), 0)::bigint
  from public.profiles p
  left join public.deliveries d
    on d.user_id = p.id
   and d.created_at >= inicio
   and d.created_at < fim
   and coalesce(d.status, 'aprovada') = 'aprovada'
  where p.approved
    and coalesce(p.role, 'member') <> 'admin'
    and (public.is_membro_aprovado() or public.is_admin())
  group by p.id, p.display_name, p.cargo;
$$;

revoke all on function public.ranking_semana(timestamptz, timestamptz) from public, anon;
grant execute on function public.ranking_semana(timestamptz, timestamptz) to authenticated;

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
