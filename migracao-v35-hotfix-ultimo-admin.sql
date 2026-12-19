-- ============================================================
-- DEAD FARM v35 — hotfix: remove a versão quebrada do guarda
-- de último admin (fn_impede_remover_ultimo_admin lia as
-- colunas papel/ativo, que não existem em profiles) e aplica
-- a versão correta (role/approved, só DELETE).
-- ============================================================

drop trigger if exists trg_impede_remover_ultimo_admin on public.profiles;
drop function if exists public.fn_impede_remover_ultimo_admin();

create or replace function public.guard_ultimo_admin_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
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

select 'v35 hotfix ultimo admin aplicado' as resultado;
