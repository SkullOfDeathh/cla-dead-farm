-- ============================================================
-- DEAD FARM (DF) — v30: último admin não apaga o próprio perfil
-- ------------------------------------------------------------
-- Achado do Agente QA (2026-12-19): a guarda do último admin era
-- BEFORE UPDATE; via DELETE o último admin conseguia apagar o
-- próprio perfil e deixar o clã sem admin. Este trigger fecha
-- o buraco reusando a mesma regra. Idempotente.
-- ============================================================

create or replace function public.guard_ultimo_admin_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Só bloqueia quando quem sai é admin aprovado e é o ÚLTIMO.
  if old.role = 'admin' and old.approved = true then
    if not exists (
      select 1 from public.profiles
      where role = 'admin' and approved = true and id <> old.id
    ) then
      raise exception 'ultimo_admin: o clã não pode ficar sem admin. Promova outro admin antes de excluir este perfil.';
    end if;
  end if;
  return old;
end;
$$;

drop trigger if exists guard_ultimo_admin_delete on public.profiles;
create trigger guard_ultimo_admin_delete
  before delete on public.profiles
  for each row execute function public.guard_ultimo_admin_delete();
