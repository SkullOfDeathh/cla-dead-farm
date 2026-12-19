-- ============================================================
-- DEAD FARM v55 — meta diária (regra do dono, 2026-12-19:
-- "a entrega da meta não é por semana, é por dia" /
-- "a meta zera todo dia: o que não entregou hoje, perdeu").
--
-- weekly_goals continua guardando os valores da semana, mas
-- agora eles são a META DE CADA DIA daquela semana
-- (ex.: 300/650/2000 por dia). A entrega conta no dia civil
-- (America/Fortaleza) em que foi registrada (created_at);
-- falta de um dia não vira dívida do próximo e sobra não
-- acumula. Dias em dias_sem_farm não têm meta.
--
-- ranking_dias devolve, por membro aprovado e por dia do
-- intervalo, os totais aprovados e pendentes daquele dia.
-- A tela monta: progresso de hoje + dias fechados na semana.
-- Seguidor não vê nada (mesma trava da v36); admin fora.
-- ============================================================

drop function if exists public.ranking_dias(timestamptz, timestamptz);
create function public.ranking_dias(inicio timestamptz, fim timestamptz)
returns table (
  user_id uuid,
  display_name text,
  codigo text,
  numero_membro int,
  patente text,
  cargo text,
  dia date,
  gasolina bigint,
  sulfur bigint,
  madeira bigint,
  pend_gasolina bigint,
  pend_sulfur bigint,
  pend_madeira bigint
)
language sql
security definer
set search_path = public
stable
as $$
  with dias as (
    select generate_series(
      (inicio at time zone 'America/Fortaleza')::date,
      ((fim - interval '1 microsecond') at time zone 'America/Fortaleza')::date,
      interval '1 day'
    )::date as dia
  ),
  membros as (
    select p.id, p.display_name, p.codigo, p.numero_membro,
           coalesce(pa.nome, p.cargo) as patente_nome
    from public.profiles p
    left join public.patentes pa on pa.id = p.patente_id
    where p.approved = true
      and coalesce(p.role, 'member') <> 'admin'
      and coalesce(p.tipo_acesso, 'membro') = 'membro'
      and (public.is_membro_aprovado() or public.is_admin())
  )
  select m.id,
         m.display_name,
         m.codigo,
         m.numero_membro,
         m.patente_nome,
         m.patente_nome,
         dias.dia,
         coalesce(sum(d.gasolina) filter (where d.status = 'aprovada'), 0),
         coalesce(sum(d.sulfur) filter (where d.status = 'aprovada'), 0),
         coalesce(sum(d.madeira) filter (where d.status = 'aprovada'), 0),
         coalesce(sum(d.gasolina) filter (where d.status = 'pendente'), 0),
         coalesce(sum(d.sulfur) filter (where d.status = 'pendente'), 0),
         coalesce(sum(d.madeira) filter (where d.status = 'pendente'), 0)
  from membros m
  cross join dias
  left join public.deliveries d
    on d.user_id = m.id
   and d.created_at >= inicio
   and d.created_at < fim
   and (d.created_at at time zone 'America/Fortaleza')::date = dias.dia
  group by m.id, m.display_name, m.codigo, m.numero_membro, m.patente_nome, dias.dia
  order by m.numero_membro nulls last, m.display_name, dias.dia;
$$;

revoke all on function public.ranking_dias(timestamptz, timestamptz) from public, anon;
grant execute on function public.ranking_dias(timestamptz, timestamptz) to authenticated;

select 'v55 meta diaria aplicada' as resultado,
  (select count(*) from pg_proc where proname = 'ranking_dias') as funcao_ranking_dias;
