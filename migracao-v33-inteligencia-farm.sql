-- ============================================================
-- DEAD FARM (DF) — v33: inteligência de dados do farm
-- ------------------------------------------------------------
-- RPC ritmo_semana(p_week_start): transforma entregas em decisão.
-- Por membro aprovado (admin fora): aprovado, pendente, falta,
-- ritmo necessário, projeção de fechamento, risco e ação sugerida.
-- Semana domingo–sábado ancorada em America/Fortaleza; dias em
-- dias_sem_farm não contam no ritmo. Idempotente.
-- Especificação completa: debate-melhorias/estrategista-dados-farm.md
-- ============================================================

create or replace function public.ritmo_semana(p_week_start date default null)
returns table (
  user_id uuid,
  display_name text,
  codigo text,
  numero_membro integer,
  semana_inicio date,
  semana_fim date,
  dias_farm_total integer,
  dias_decorridos integer,
  dias_restantes integer,
  evento_hoje boolean,
  recursos jsonb,
  dias_ativos integer,
  constancia numeric,
  pendente_mais_antigo_horas numeric,
  entregou_hoje boolean,
  risco_geral text,
  acao_sugerida text,
  motivo_acao text
)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_hoje date := (now() at time zone 'America/Fortaleza')::date;
  v_ws date;
  v_inicio timestamptz;
  v_fim timestamptz;
  v_total integer;
  v_decorridos integer;
  v_restantes integer;
  v_fracao_hoje numeric := 0;
  v_evento_hoje boolean := false;
  v_meta_g integer;
  v_meta_s integer;
  v_meta_m integer;
  v_dias_hist integer;
begin
  -- Semana pedida (ou a atual), sempre ancorada no domingo.
  v_ws := coalesce(p_week_start, v_hoje);
  v_ws := v_ws - extract(dow from v_ws)::integer;
  v_inicio := (v_ws::timestamp at time zone 'America/Fortaleza');
  v_fim := v_inicio + interval '7 days';

  -- Dias de farm da semana (evento não conta).
  select count(*)::integer,
         count(*) filter (where d < v_hoje)::integer,
         count(*) filter (where d >= v_hoje)::integer
    into v_total, v_decorridos, v_restantes
  from generate_series(v_ws, v_ws + 6, interval '1 day') as g(d)
  where not exists (select 1 from public.dias_sem_farm e where e.data = g.d::date);

  -- Fração do dia de hoje já decorrida (só se hoje é dia de farm da semana).
  if v_hoje between v_ws and v_ws + 6
     and not exists (select 1 from public.dias_sem_farm e where e.data = v_hoje) then
    v_fracao_hoje := extract(epoch from (now() at time zone 'America/Fortaleza')::time) / 86400.0;
  end if;
  v_evento_hoje := exists (select 1 from public.dias_sem_farm e where e.data = v_hoje)
                   and v_hoje between v_ws and v_ws + 6;

  select coalesce(w.gasolina, 0), coalesce(w.sulfur, 0), coalesce(w.madeira, 0)
    into v_meta_g, v_meta_s, v_meta_m
  from public.weekly_goals w
  where w.week_start = v_ws;
  if not found then
    v_meta_g := 0; v_meta_s := 0; v_meta_m := 0;
  end if;

  -- Dias de farm das 4 semanas fechadas anteriores (base do ritmo histórico).
  select count(*)::integer into v_dias_hist
  from generate_series(v_ws - 28, v_ws - 1, interval '1 day') as g(d)
  where not exists (select 1 from public.dias_sem_farm e where e.data = g.d::date);
  v_dias_hist := greatest(v_dias_hist, 1);

  return query
  with membros as (
    select p.id, p.display_name, p.codigo, p.numero_membro
    from public.profiles p
    where p.approved = true
      and coalesce(p.tipo_acesso, 'membro') = 'membro'
      and coalesce(p.role, 'member') <> 'admin'
      and (public.is_admin() or public.is_membro_aprovado() or p.id = auth.uid())
  ),
  entregas as (
    select d.user_id,
      coalesce(sum(d.gasolina) filter (where d.status = 'aprovada'), 0)::integer as ap_g,
      coalesce(sum(d.sulfur)   filter (where d.status = 'aprovada'), 0)::integer as ap_s,
      coalesce(sum(d.madeira)  filter (where d.status = 'aprovada'), 0)::integer as ap_m,
      coalesce(sum(d.gasolina) filter (where d.status = 'pendente'), 0)::integer as pe_g,
      coalesce(sum(d.sulfur)   filter (where d.status = 'pendente'), 0)::integer as pe_s,
      coalesce(sum(d.madeira)  filter (where d.status = 'pendente'), 0)::integer as pe_m,
      count(distinct (d.created_at at time zone 'America/Fortaleza')::date)
        filter (where d.status = 'aprovada')::integer as dias_ativos,
      min(d.created_at) filter (where d.status = 'pendente') as pendente_desde,
      bool_or((d.created_at at time zone 'America/Fortaleza')::date = v_hoje
              and d.status in ('aprovada', 'pendente')) as entregou_hoje
    from public.deliveries d
    where d.created_at >= v_inicio and d.created_at < v_fim
    group by d.user_id
  ),
  historico as (
    select d.user_id,
      (coalesce(sum(d.gasolina), 0)::numeric / v_dias_hist) as hist_g,
      (coalesce(sum(d.sulfur), 0)::numeric / v_dias_hist) as hist_s,
      (coalesce(sum(d.madeira), 0)::numeric / v_dias_hist) as hist_m
    from public.deliveries d
    where d.status = 'aprovada'
      and d.created_at >= v_inicio - interval '28 days'
      and d.created_at < v_inicio
    group by d.user_id
  ),
  base as (
    select m.id, m.display_name, m.codigo, m.numero_membro,
      coalesce(e.ap_g, 0) as ap_g, coalesce(e.ap_s, 0) as ap_s, coalesce(e.ap_m, 0) as ap_m,
      coalesce(e.pe_g, 0) as pe_g, coalesce(e.pe_s, 0) as pe_s, coalesce(e.pe_m, 0) as pe_m,
      coalesce(e.dias_ativos, 0) as dias_ativos,
      e.pendente_desde,
      coalesce(e.entregou_hoje, false) as entregou_hoje,
      coalesce(h.hist_g, 0) as hist_g, coalesce(h.hist_s, 0) as hist_s, coalesce(h.hist_m, 0) as hist_m,
      (v_decorridos + v_fracao_hoje) as decorrido_equiv,
      greatest(v_restantes - v_fracao_hoje, 0) as restante_equiv
    from membros m
    left join entregas e on e.user_id = m.id
    left join historico h on h.user_id = m.id
  ),
  -- Cálculo por recurso (gasolina / sulfur / madeira), mesmo molde.
  calc as (
    select b.*,
      -- gasolina
      case when v_meta_g > 0 then greatest(v_meta_g - b.ap_g, 0) end as falta_g,
      case when v_meta_g > 0 then greatest(v_meta_g - b.ap_g - b.pe_g, 0) end as falta_cp_g,
      case when v_meta_g > 0 and v_restantes > 0 then ceil(greatest(v_meta_g - b.ap_g, 0)::numeric / v_restantes)::integer end as ritmo_nec_g,
      (b.ap_g + (case when b.hist_g > 0 and b.decorrido_equiv >= 1 then 0.5 * (b.ap_g / b.decorrido_equiv) + 0.5 * b.hist_g
                      when b.hist_g > 0 then b.hist_g
                      when b.decorrido_equiv >= 0.25 then b.ap_g / b.decorrido_equiv else 0 end) * b.restante_equiv) as proj_g,
      -- sulfur
      case when v_meta_s > 0 then greatest(v_meta_s - b.ap_s, 0) end as falta_s,
      case when v_meta_s > 0 then greatest(v_meta_s - b.ap_s - b.pe_s, 0) end as falta_cp_s,
      case when v_meta_s > 0 and v_restantes > 0 then ceil(greatest(v_meta_s - b.ap_s, 0)::numeric / v_restantes)::integer end as ritmo_nec_s,
      (b.ap_s + (case when b.hist_s > 0 and b.decorrido_equiv >= 1 then 0.5 * (b.ap_s / b.decorrido_equiv) + 0.5 * b.hist_s
                      when b.hist_s > 0 then b.hist_s
                      when b.decorrido_equiv >= 0.25 then b.ap_s / b.decorrido_equiv else 0 end) * b.restante_equiv) as proj_s,
      -- madeira
      case when v_meta_m > 0 then greatest(v_meta_m - b.ap_m, 0) end as falta_m,
      case when v_meta_m > 0 then greatest(v_meta_m - b.ap_m - b.pe_m, 0) end as falta_cp_m,
      case when v_meta_m > 0 and v_restantes > 0 then ceil(greatest(v_meta_m - b.ap_m, 0)::numeric / v_restantes)::integer end as ritmo_nec_m,
      (b.ap_m + (case when b.hist_m > 0 and b.decorrido_equiv >= 1 then 0.5 * (b.ap_m / b.decorrido_equiv) + 0.5 * b.hist_m
                      when b.hist_m > 0 then b.hist_m
                      when b.decorrido_equiv >= 0.25 then b.ap_m / b.decorrido_equiv else 0 end) * b.restante_equiv) as proj_m
    from base b
  ),
  riscos as (
    select c.*,
      case
        when v_meta_g = 0 then 'sem_meta'
        when c.ap_g >= v_meta_g then 'verde'
        when c.falta_cp_g = 0 then 'aguardando_comando'
        when v_restantes = 0 then 'vermelho'
        when c.decorrido_equiv < 1 and c.hist_g = 0 then 'observando'
        when c.proj_g >= v_meta_g * 0.98 then 'verde'
        when c.proj_g >= v_meta_g * 0.75
             or (c.ritmo_nec_g is not null and c.ritmo_nec_g <= greatest(c.hist_g, case when c.decorrido_equiv >= 0.25 then c.ap_g / c.decorrido_equiv else 0 end) * 1.6) then 'amarelo'
        else 'vermelho'
      end as risco_g,
      case
        when v_meta_s = 0 then 'sem_meta'
        when c.ap_s >= v_meta_s then 'verde'
        when c.falta_cp_s = 0 then 'aguardando_comando'
        when v_restantes = 0 then 'vermelho'
        when c.decorrido_equiv < 1 and c.hist_s = 0 then 'observando'
        when c.proj_s >= v_meta_s * 0.98 then 'verde'
        when c.proj_s >= v_meta_s * 0.75
             or (c.ritmo_nec_s is not null and c.ritmo_nec_s <= greatest(c.hist_s, case when c.decorrido_equiv >= 0.25 then c.ap_s / c.decorrido_equiv else 0 end) * 1.6) then 'amarelo'
        else 'vermelho'
      end as risco_s,
      case
        when v_meta_m = 0 then 'sem_meta'
        when c.ap_m >= v_meta_m then 'verde'
        when c.falta_cp_m = 0 then 'aguardando_comando'
        when v_restantes = 0 then 'vermelho'
        when c.decorrido_equiv < 1 and c.hist_m = 0 then 'observando'
        when c.proj_m >= v_meta_m * 0.98 then 'verde'
        when c.proj_m >= v_meta_m * 0.75
             or (c.ritmo_nec_m is not null and c.ritmo_nec_m <= greatest(c.hist_m, case when c.decorrido_equiv >= 0.25 then c.ap_m / c.decorrido_equiv else 0 end) * 1.6) then 'amarelo'
        else 'vermelho'
      end as risco_m
    from calc c
  )
  select r.id,
    r.display_name,
    r.codigo,
    r.numero_membro,
    v_ws,
    v_ws + 6,
    v_total,
    v_decorridos,
    v_restantes,
    v_evento_hoje,
    jsonb_build_object(
      'gasolina', jsonb_build_object(
        'meta', v_meta_g, 'aprovado', r.ap_g, 'pendente', r.pe_g,
        'falta', r.falta_g, 'falta_com_pendente', r.falta_cp_g,
        'ritmo_necessario', r.ritmo_nec_g,
        'projecao', round(r.proj_g)::integer,
        'vai_bater', case when v_meta_g > 0 then r.proj_g >= v_meta_g end,
        'risco', r.risco_g),
      'sulfur', jsonb_build_object(
        'meta', v_meta_s, 'aprovado', r.ap_s, 'pendente', r.pe_s,
        'falta', r.falta_s, 'falta_com_pendente', r.falta_cp_s,
        'ritmo_necessario', r.ritmo_nec_s,
        'projecao', round(r.proj_s)::integer,
        'vai_bater', case when v_meta_s > 0 then r.proj_s >= v_meta_s end,
        'risco', r.risco_s),
      'madeira', jsonb_build_object(
        'meta', v_meta_m, 'aprovado', r.ap_m, 'pendente', r.pe_m,
        'falta', r.falta_m, 'falta_com_pendente', r.falta_cp_m,
        'ritmo_necessario', r.ritmo_nec_m,
        'projecao', round(r.proj_m)::integer,
        'vai_bater', case when v_meta_m > 0 then r.proj_m >= v_meta_m end,
        'risco', r.risco_m)
    ),
    r.dias_ativos,
    case when v_decorridos > 0 then round(r.dias_ativos::numeric / v_decorridos, 2) end,
    case when r.pendente_desde is not null
      then round(extract(epoch from (now() - r.pendente_desde)) / 3600.0, 1) end,
    r.entregou_hoje,
    -- risco geral = pior risco entre recursos com meta
    case
      when 'vermelho' in (r.risco_g, r.risco_s, r.risco_m) then 'vermelho'
      when 'amarelo' in (r.risco_g, r.risco_s, r.risco_m) then 'amarelo'
      when 'observando' in (r.risco_g, r.risco_s, r.risco_m) then 'observando'
      when 'aguardando_comando' in (r.risco_g, r.risco_s, r.risco_m) then 'aguardando_comando'
      when 'verde' in (r.risco_g, r.risco_s, r.risco_m) then 'verde'
      else 'sem_meta'
    end,
    -- ação sugerida (cobrança inteligente, regras na especificação)
    case
      when v_meta_g = 0 and v_meta_s = 0 and v_meta_m = 0 then 'sem_meta'
      when (v_meta_g = 0 or r.ap_g >= v_meta_g)
       and (v_meta_s = 0 or r.ap_s >= v_meta_s)
       and (v_meta_m = 0 or r.ap_m >= v_meta_m) then 'meta_completa'
      when 'aguardando_comando' in (r.risco_g, r.risco_s, r.risco_m)
       and not ('amarelo' in (r.risco_g, r.risco_s, r.risco_m) or 'vermelho' in (r.risco_g, r.risco_s, r.risco_m)) then 'aprovar_pendente'
      when v_evento_hoje then 'nenhuma'
      when r.entregou_hoje and v_restantes > 1 then 'nenhuma'
      when 'vermelho' in (r.risco_g, r.risco_s, r.risco_m) then 'cobrar_membro'
      when 'amarelo' in (r.risco_g, r.risco_s, r.risco_m) then 'cobrar_membro'
      when 'observando' in (r.risco_g, r.risco_s, r.risco_m) then 'observando'
      else 'nenhuma'
    end,
    case
      when v_meta_g = 0 and v_meta_s = 0 and v_meta_m = 0 then 'Meta da semana ainda não definida.'
      when (v_meta_g = 0 or r.ap_g >= v_meta_g)
       and (v_meta_s = 0 or r.ap_s >= v_meta_s)
       and (v_meta_m = 0 or r.ap_m >= v_meta_m) then 'Meta completa. Reconhecer no grupo.'
      when 'aguardando_comando' in (r.risco_g, r.risco_s, r.risco_m)
       and not ('amarelo' in (r.risco_g, r.risco_s, r.risco_m) or 'vermelho' in (r.risco_g, r.risco_s, r.risco_m)) then 'O membro já entregou o que falta — aprovar a pendente, não cobrar o membro.'
      when v_evento_hoje then 'Dia de evento: farm não obrigatório, não cobrar.'
      when r.entregou_hoje and v_restantes > 1 then 'Já entregou hoje: deixar o dia correr.'
      when 'vermelho' in (r.risco_g, r.risco_s, r.risco_m) and v_restantes <= 1 then 'Fechamento: projeção abaixo da meta e a semana acaba.'
      when 'vermelho' in (r.risco_g, r.risco_s, r.risco_m) then 'Projeção abaixo de 75% da meta ou ritmo necessário acima da capacidade.'
      when 'amarelo' in (r.risco_g, r.risco_s, r.risco_m) then 'No limite: um empurrão leve resolve.'
      when 'observando' in (r.risco_g, r.risco_s, r.risco_m) then 'Sem base ainda (início de semana ou membro novo).'
      else 'Em ritmo. Nada a fazer.'
    end
  from riscos r
  order by r.numero_membro nulls last, r.display_name;
end;
$$;

revoke all on function public.ritmo_semana(date) from public, anon;
grant execute on function public.ritmo_semana(date) to authenticated;

-- Sugestão de meta justa pra próxima semana (calibração, ver especificação §1.6)
create or replace function public.meta_sugerida(p_recurso text default 'gasolina')
returns table (
  recurso text,
  meta_atual integer,
  mediana_4sem numeric,
  taxa_bateram numeric,
  meta_sugerida integer,
  motivo text
)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_hoje date := (now() at time zone 'America/Fortaleza')::date;
  v_ws date := v_hoje - extract(dow from v_hoje)::integer;
  v_meta integer;
  v_mediana numeric;
  v_taxa numeric;
  v_sugerida integer;
  v_motivo text;
begin
  if p_recurso not in ('gasolina', 'sulfur', 'madeira') then
    raise exception 'formato: recurso inválido (%).', p_recurso;
  end if;

  select case p_recurso when 'gasolina' then w.gasolina when 'sulfur' then w.sulfur else w.madeira end
    into v_meta
  from public.weekly_goals w where w.week_start = v_ws;
  v_meta := coalesce(v_meta, 0);

  -- Mediana dos totais aprovados por membro/semana nas 4 semanas fechadas.
  select percentile_cont(0.5) within group (order by total)
    into v_mediana
  from (
    select sum(case p_recurso when 'gasolina' then d.gasolina when 'sulfur' then d.sulfur else d.madeira end) as total
    from public.deliveries d
    join public.profiles p on p.id = d.user_id
    where d.status = 'aprovada'
      and coalesce(p.tipo_acesso, 'membro') = 'membro'
      and coalesce(p.role, 'member') <> 'admin'
      and d.created_at >= ((v_ws - 28)::timestamp at time zone 'America/Fortaleza')
      and d.created_at < (v_ws::timestamp at time zone 'America/Fortaleza')
    group by d.user_id, date_trunc('week', (d.created_at at time zone 'America/Fortaleza') + interval '1 day')
  ) t;

  -- Taxa de membros que bateram a meta na última semana fechada.
  select case when count(*) = 0 then null
              else count(*) filter (where total >= coalesce(g.meta_semana, 0))::numeric / count(*) end
    into v_taxa
  from (
    select d.user_id,
      sum(case p_recurso when 'gasolina' then d.gasolina when 'sulfur' then d.sulfur else d.madeira end) as total
    from public.deliveries d
    join public.profiles p on p.id = d.user_id
    where d.status = 'aprovada'
      and coalesce(p.tipo_acesso, 'membro') = 'membro'
      and coalesce(p.role, 'member') <> 'admin'
      and d.created_at >= ((v_ws - 7)::timestamp at time zone 'America/Fortaleza')
      and d.created_at < (v_ws::timestamp at time zone 'America/Fortaleza')
    group by d.user_id
  ) u
  cross join lateral (
    select case p_recurso when 'gasolina' then w.gasolina when 'sulfur' then w.sulfur else w.madeira end as meta_semana
    from public.weekly_goals w where w.week_start = v_ws - 7
  ) g;

  if v_meta = 0 then
    v_sugerida := coalesce(round(v_mediana)::integer, 0);
    v_motivo := 'Sem meta atual: sugerida = mediana das últimas 4 semanas.';
  elsif v_taxa is not null and v_taxa >= 0.8 and coalesce(v_mediana, 0) > v_meta * 1.2 then
    v_sugerida := round(v_meta * 1.1)::integer;
    v_motivo := 'Quase todos bateram com folga: sobe 10%.';
  elsif v_taxa is not null and v_taxa < 0.34 then
    v_sugerida := round(v_meta * 0.9)::integer;
    v_motivo := 'Menos de 1/3 bateu: desce 10% pra não desanimar.';
  else
    v_sugerida := v_meta;
    v_motivo := 'Meta calibrada: mantém.';
  end if;

  return query select p_recurso, v_meta, v_mediana, v_taxa, v_sugerida, v_motivo;
end;
$$;

revoke all on function public.meta_sugerida(text) from public, anon;
grant execute on function public.meta_sugerida(text) to authenticated;
