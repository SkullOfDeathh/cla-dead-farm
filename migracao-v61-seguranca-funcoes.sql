-- ============================================================
-- v61 — Endurece funções do banco (alertas do Supabase Advisor)
-- ------------------------------------------------------------
-- O que muda:
-- 1) Funções de gatilho (trigger) deixam de aparecer na API pública.
--    Gatilhos continuam disparando normalmente: o Postgres não checa
--    EXECUTE quando o gatilho dispara.
-- 2) validar_lider_entrega e proximo_numero_membro deixam de ser
--    chamáveis por visitantes sem login (hoje qualquer pessoa pode
--    descobrir nomes de membros testando códigos). Elas só são usadas
--    por gatilhos SECURITY DEFINER, que rodam como dono e não são afetados.
-- 3) search_path fixo nas funções que ainda não tinham.
-- 4) Remove índice duplicado em deliveries (idx_deliveries_created era
--    idêntico a deliveries_created_idx: created_at DESC).
-- O que NÃO muda: is_admin, is_approved, is_membro_aprovado e
-- tem_permissao seguem liberadas, porque as regras (RLS) dependem delas.
-- ============================================================

begin;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and pg_get_function_result(p.oid) = 'trigger'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

revoke execute on function public.validar_lider_entrega(text) from public, anon, authenticated;
revoke execute on function public.proximo_numero_membro() from public, anon, authenticated;

alter function public.codigo_membro(integer)            set search_path = public;
alter function public.guard_profile_columns()           set search_path = public;
alter function public.guard_ficha_id()                  set search_path = public;
alter function public.guard_delivery_pending_limit()    set search_path = public;
alter function public.guard_delivery_edit_approved()    set search_path = public;
alter function public.guard_delivery_self_approve()     set search_path = public;
alter function public.guard_delivery_approved_member()  set search_path = public;

drop index if exists public.idx_deliveries_created;

commit;
