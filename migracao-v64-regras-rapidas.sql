-- ============================================================
-- v64 — Regras de segurança (RLS) mais rápidas, mesmo acesso
-- ------------------------------------------------------------
-- 1) auth.uid() -> (select auth.uid()): o Postgres calcula o usuário
--    uma vez por consulta, não uma vez por linha.
-- 2) Políticas "gerenciar" (FOR ALL) deixam de repetir a leitura:
--    viram INSERT/UPDATE/DELETE. A leitura continua na política de
--    leitura, que já cobria quem gerencia (em patentes e
--    patente_permissoes a leitura ganha o "ou quem gerencia" explícito,
--    pra ninguém perder nada).
-- 3) deliveries: "aprovar" + "membro atualiza a própria" viram uma
--    política de UPDATE só, com as duas condições (mesmo resultado).
-- Ninguém ganha nem perde acesso.
-- ============================================================

-- 1) auth.uid() calculado uma vez
alter policy "advertencias: leitura" on public.advertencias
  using ((membro_id = (select auth.uid())) or tem_permissao('advertencias_aplicar') or tem_permissao('advertencias_gerenciar'));
alter policy "entregas: excluir" on public.deliveries
  using (is_admin() or tem_permissao('farm_aprovar_entregas') or ((user_id = (select auth.uid())) and (status = any (array['pendente','rejeitada']))));
alter policy "entregas: leitura" on public.deliveries
  using ((user_id = (select auth.uid())) or is_admin() or tem_permissao('farm_aprovar_entregas') or tem_permissao('relatorios_ver'));
alter policy "entregas: membro aprovado insere" on public.deliveries
  with check ((user_id = (select auth.uid())) and is_membro_aprovado());
alter policy "auditoria_admin" on public.deliveries_auditoria
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
alter policy "formularios: enviar" on public.formularios_admin
  with check ((autor = (select auth.uid())) and tem_permissao('formularios_acessar'));
alter policy "formularios: leitura" on public.formularios_admin
  using ((autor = (select auth.uid())) or tem_permissao('formularios_gerenciar'));
alter policy "perfis: atualizar" on public.profiles
  using ((id = (select auth.uid())) or is_admin() or tem_permissao('membros_gerenciar') or tem_permissao('aprovacoes_membros') or tem_permissao('membros_patentes'))
  with check ((id = (select auth.uid())) or is_admin() or tem_permissao('membros_gerenciar') or tem_permissao('aprovacoes_membros') or tem_permissao('membros_patentes'));
alter policy "perfis: excluir" on public.profiles
  using ((id = (select auth.uid())) or is_admin());
alter policy "perfis: leitura" on public.profiles
  using ((id = (select auth.uid())) or is_admin() or tem_permissao('membros_gerenciar') or tem_permissao('aprovacoes_membros') or tem_permissao('relatorios_ver') or tem_permissao('farm_aprovar_entregas') or tem_permissao('cnc_acessar') or tem_permissao('advertencias_aplicar'));
alter policy "profiles: criar proprio" on public.profiles
  with check ((id = (select auth.uid())) and (role = 'member') and (approved = false));

-- 3) deliveries: um UPDATE só
drop policy "entregas: aprovar" on public.deliveries;
drop policy "entregas: membro atualiza a própria" on public.deliveries;
create policy "entregas: atualizar" on public.deliveries for update to authenticated
  using (is_admin() or tem_permissao('farm_aprovar_entregas') or ((user_id = (select auth.uid())) and is_membro_aprovado()))
  with check (is_admin() or tem_permissao('farm_aprovar_entregas') or ((user_id = (select auth.uid())) and is_membro_aprovado()));

-- 2) "gerenciar" sem repetir a leitura
-- dias_sem_farm (leitura: todos)
drop policy "dias sem farm: gerenciar" on public.dias_sem_farm;
create policy "dias sem farm: inserir" on public.dias_sem_farm for insert to authenticated with check (is_admin() or tem_permissao('farm_metas'));
create policy "dias sem farm: alterar" on public.dias_sem_farm for update to authenticated using (is_admin() or tem_permissao('farm_metas')) with check (is_admin() or tem_permissao('farm_metas'));
create policy "dias sem farm: excluir" on public.dias_sem_farm for delete to authenticated using (is_admin() or tem_permissao('farm_metas'));
-- weekly_goals (leitura: todos)
drop policy "metas: gerenciar" on public.weekly_goals;
create policy "metas: inserir" on public.weekly_goals for insert to authenticated with check (is_admin() or tem_permissao('farm_metas'));
create policy "metas: alterar" on public.weekly_goals for update to authenticated using (is_admin() or tem_permissao('farm_metas')) with check (is_admin() or tem_permissao('farm_metas'));
create policy "metas: excluir" on public.weekly_goals for delete to authenticated using (is_admin() or tem_permissao('farm_metas'));
-- lideres (leitura: todos)
drop policy "lideres: gerenciar" on public.lideres;
create policy "lideres: inserir" on public.lideres for insert to authenticated with check (is_admin() or tem_permissao('farm_oficiais'));
create policy "lideres: alterar" on public.lideres for update to authenticated using (is_admin() or tem_permissao('farm_oficiais')) with check (is_admin() or tem_permissao('farm_oficiais'));
create policy "lideres: excluir" on public.lideres for delete to authenticated using (is_admin() or tem_permissao('farm_oficiais'));
-- fas (leitura já inclui membros_gerenciar)
drop policy "fas: gerenciar" on public.fas;
create policy "fas: inserir" on public.fas for insert to authenticated with check (tem_permissao('membros_gerenciar'));
create policy "fas: alterar" on public.fas for update to authenticated using (tem_permissao('membros_gerenciar')) with check (tem_permissao('membros_gerenciar'));
create policy "fas: excluir" on public.fas for delete to authenticated using (tem_permissao('membros_gerenciar'));
-- vagas (leitura já inclui cr_vagas e cr_gerenciar)
drop policy "vagas: gerenciar" on public.vagas;
create policy "vagas: inserir" on public.vagas for insert to authenticated with check (tem_permissao('cr_vagas') or tem_permissao('cr_gerenciar'));
create policy "vagas: alterar" on public.vagas for update to authenticated using (tem_permissao('cr_vagas') or tem_permissao('cr_gerenciar')) with check (tem_permissao('cr_vagas') or tem_permissao('cr_gerenciar'));
create policy "vagas: excluir" on public.vagas for delete to authenticated using (tem_permissao('cr_vagas') or tem_permissao('cr_gerenciar'));
-- patentes (leitura ganha "ou quem gerencia")
drop policy "patentes: gerenciar" on public.patentes;
alter policy "patentes: leitura" on public.patentes using (is_approved() or tem_permissao('patentes_gerenciar'));
create policy "patentes: inserir" on public.patentes for insert to authenticated with check (tem_permissao('patentes_gerenciar'));
create policy "patentes: alterar" on public.patentes for update to authenticated using (tem_permissao('patentes_gerenciar')) with check (tem_permissao('patentes_gerenciar'));
create policy "patentes: excluir" on public.patentes for delete to authenticated using (tem_permissao('patentes_gerenciar'));
-- patente_permissoes (leitura ganha "ou quem gerencia")
drop policy "patente_permissoes: gerenciar" on public.patente_permissoes;
alter policy "patente_permissoes: leitura" on public.patente_permissoes using (is_approved() or tem_permissao('permissoes_gerenciar'));
create policy "patente_permissoes: inserir" on public.patente_permissoes for insert to authenticated with check (tem_permissao('permissoes_gerenciar'));
create policy "patente_permissoes: alterar" on public.patente_permissoes for update to authenticated using (tem_permissao('permissoes_gerenciar')) with check (tem_permissao('permissoes_gerenciar'));
create policy "patente_permissoes: excluir" on public.patente_permissoes for delete to authenticated using (tem_permissao('permissoes_gerenciar'));
