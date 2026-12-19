-- ============================================================
-- DEAD FARM v37 — hotfix BUG-7: dono apagava a própria entrega
-- aprovada. As policies de DELETE vigentes não restringiam o
-- status (e havia uma legada duplicada). Regra da v29: dono só
-- apaga entrega pendente ou rejeitada; aprovada só sai pela
-- mão do Comando (admin ou farm_aprovar_entregas).
-- ============================================================

drop policy if exists "deliveries_delete_own_or_admin" on public.deliveries;
drop policy if exists "entregas: excluir" on public.deliveries;
drop policy if exists "entregas: excluir propria ou admin" on public.deliveries;

create policy "entregas: excluir" on public.deliveries
  for delete to authenticated
  using (
    public.is_admin()
    or public.tem_permissao('farm_aprovar_entregas')
    or (user_id = auth.uid() and status in ('pendente', 'rejeitada'))
  );

select 'v37 hotfix delete entrega aplicado' as resultado;
