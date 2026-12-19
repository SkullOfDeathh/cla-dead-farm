-- ============================================================
-- DEAD FARM v37 — hotfix: a função entrega_editada() vigente
-- (sobra de uma transcrição errada da v29) exige a permissão
-- 'entregas_decidir', que não existe no catálogo — na prática
-- só o admin conseguia aprovar entregas. A chave do produto é
-- 'farm_aprovar_entregas' (front + seeds de patentes). Este
-- hotfix remove a função errada e instala a correta da v29.
-- ============================================================

drop trigger if exists trg_entrega_editada on public.deliveries;
drop function if exists public.entrega_editada();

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
    perform public.validar_lider_entrega(new.lider);
    new.status := 'pendente';
  elsif new.status is distinct from old.status then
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

create trigger trg_entrega_editada
  before update on public.deliveries
  for each row execute function public.entrega_editada_pendente();

select 'v37 hotfix entrega editada aplicado' as resultado;
