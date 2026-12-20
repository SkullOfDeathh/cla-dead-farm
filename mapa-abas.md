# Mapa de abas do DEAD FARM (vivo)

Registro de navegação do site. A fonte da verdade no código é a lista `NAVEGACAO`
em `semana1-patentes-codigos/app.js` — menu, barra inferior e badges derivam dela.
Este mapa espelha a lista pra leitura humana. **Mudou a lista? Atualiza este mapa**
(o `scripts/verificar.py` cobra: todo id do registro precisa aparecer aqui).

Regras que não mudam: ids `painel-*` nunca são renomeados (só rótulo/grupo/ordem);
seguidor só vê o Início vazio; meta nunca muda sozinha; função preservada só entra
com ordem explícita do dono, absorvendo uma superfície atual.

## Registro de navegação (v59)

| id | Rótulo (menu) | Curto (barra) | Grupo | Barra | Permissão | Badge |
|---|---|---|---|---|---|---|
| `painel-ranking` | Hoje | Hoje | Farm | membro 1 · liderança 1 · admin 1 | — (membro aprovado) | — |
| `painel-registrar` | Registrar | Registrar | Farm | membro 2 · liderança 2 | só membro (admin não entrega) | — |
| `painel-historico` | Minhas entregas | Entregas | Farm | membro 3 | só membro | — |
| `painel-registro` | Minha ficha | Ficha | Clã | — (card "Falta seu ID" no Hoje) | só membro | id ("!" sem ID) |
| `painel-gerenciar-fichas` | Gerenciar fichas | Fichas | Gestão | — | `membros_gerenciar` | — |
| `painel-resumo` | Números da semana | Números | Gestão | — | `relatorios_ver` | — |
| `painel-lideranca` | Liderança | Liderança | Gestão | liderança 4 · admin 3 | liderança (`farm_aprovar_entregas` ou `membros_gerenciar`) | — |
| `painel-aprovar-entregas` | Entregas pendentes (n) | Aprovar | Gestão | liderança 3 · admin 2 | `farm_aprovar_entregas` (decide) ou `relatorios_ver` (lê Todas as entregas) | entregas |
| `painel-aprovacoes` | Membros e códigos (n) | Membros | Gestão | — (badge no Mais) | `aprovacoes_membros` | cadastros |
| `painel-metas` | Meta do dia | Meta | Gestão | — | `farm_metas` | — |
| `painel-lideres` | Quem recebe | Recebe | Gestão | — | `farm_oficiais` | — |
| `painel-permissoes` | Patentes | Patentes | Gestão | — | `permissoes_gerenciar` ou `patentes_gerenciar` | — |
| `painel-inicio` | Início | Início | Clã | — (seguidor não tem barra) | exceção: seguidor | — |

Seções que moram dentro de painéis (não são abas): Semanas anteriores é uma
seção recolhível lazy dentro do Hoje (`painel-ranking`); Todas as entregas é o
filtro de leitura dentro de Entregas pendentes (`painel-aprovar-entregas`);
Fichas do clã (mini-carteirinhas públicas) mora dentro da Minha ficha.
Os painéis antigos de Semanas anteriores e de Entregas da semana foram
absorvidos nessas seções na v59 — os destinos antigos não existem mais.

Barra inferior por papel (máx. 5, rótulo ≤10 caracteres, item ativo com pílula):

- **Membro:** Hoje · Registrar · Entregas · Mais
- **Membro com liderança:** Hoje · Registrar · Aprovar (n) · Liderança · Mais
- **Admin:** Hoje · Aprovar (n) · Liderança · Mais
- **Seguidor:** sem barra

"Mais" soma o resto dos badges (cadastros pendentes + ID faltando) e some quando zera.
Exceções declaradas de `mostrarPainel`: `painel-inicio` (seguidor) e `painel-registrar`
durante uma edição em andamento. Origens de edição válidas: `painel-historico` e
`painel-aprovar-entregas` (editar pelo filtro Todas as entregas volta pra lá, com o
filtro restaurado). Realtime (Q4): não remonta painel com formulário sujo/edição em
andamento, preserva painel ativo/scroll/foco/details, e atualiza badges e rótulos
com contagem sem trocar de painel.

## Checklist de celular (a cada pacote)

- [ ] 360px, 390px e 420px: nada transborda, nada desalinha (print do dono no iPhone manda)
- [ ] PWA instalado: barra inferior visível, safe-area ok, atualização entra sozinha
- [ ] Conta membro: Hoje → Registrar → Minhas entregas em ≤3 toques; falta de hoje igual em toda tela
- [ ] Conta admin: Aprovar na barra com badge certo; aviso de entrega nova abre a fila
- [ ] Conta seguidor: só Início vazio, sem barra, sem dados
- [ ] Editar entrega e receber atualização ao vivo no meio: nada do que foi digitado se perde (Q4: formulário sujo não remonta; scroll/foco/details preservados)
- [ ] Minha ficha: carteirinha em destaque + mini-carteirinhas públicas; Gerenciar fichas só com `membros_gerenciar`, linhas alinhadas em grade
- [ ] Hoje: Semanas anteriores só carrega ao expandir; Entregas pendentes: filtro Todas as entregas legível sem permissão de aprovar
- [ ] `python3 scripts/verificar.py` → "LIBERADO pra publicar" (smoke de ids verde)

## Futuro (onde cada função preservada mora quando o dono ordenar)

- **Membros/fãs (S2):** seção dentro de Gerenciar fichas, absorvendo "Seguidores" de Membros e códigos.
- **Advertências (S3):** membro vê as suas na Minha ficha; Comando gere em Gestão.
- **Formulário administrativo + Relatórios (S4):** Relatórios absorve Números da semana + tabela de membros.
- **CR (S5):** grupo Recrutamento nasce aqui. Decisão pendente: vagas públicas quebrariam "seguidor só vê Início vazio"?
- **CNC (S6):** reusa o formulário de ficha de Gerenciar fichas — proibido segundo formulário.
- **Hub Gestão (Pacote 6, opcional):** Liderança + Números da semana fundem só se o Pacote 4 não bastar; Aprovar nunca entra no hub.
- Regra de entrada: menu do admin nunca passa de ~12 itens; cada função nova absorve uma superfície atual.

## Changelog

### v60 — hotfix do filtro de entregas
- Corrige o clique morto do filtro "Todas as entregas" (e do botão "Ver semanas anteriores"): os dois data-* faltavam no seletor de delegação de cliques.
- verificar.py ganha a asserção "ramos de clique ⊆ seletor de delegação" pra esse bug não voltar.
- Sem mudança de comportamento além de os dois botões voltarem a funcionar.

- **v59 (2026-12-19):** Pacote 5 do painel de abas — fichas separadas: Minha ficha (carteirinha em destaque, salvar ID, mini-carteirinhas públicas do clã) e Gerenciar fichas (`membros_gerenciar`: lista completa em grade fixa, toolbar fixa de busca/filtro, formulário em "+ Nova ficha" que abre ao editar e no erro), com a trava de dados da v56 intacta.
- **v59:** fusões do Farm — Semanas anteriores vira seção recolhível lazy dentro do Hoje; Todas as entregas vira filtro de leitura dentro de Entregas pendentes (quem só lê continua lendo, sem aprovar; edição volta pro filtro certo); Membros e códigos deixa só os pendentes abertos, com aprovados/seguidores/códigos recolhidos e contadores.
- **v59:** onda 2 de nomes (Gestão, Números da semana, Membros e códigos (n), Meta do dia, Dias de evento, Quem recebe, Patentes) + guardas Q4 do realtime: formulário sujo/edição em andamento não remonta, scroll/foco/details preservados, badges e rótulos com contagem atualizam sem trocar o painel ativo.

- **v58 (2026-12-19):** Pacote 4 do painel de abas — cálculo único "clã hoje" (`calcularClaHoje()`): bento, badges, pendências, Resumo e Liderança leem os mesmos números (fecharam/travando/falta idênticos aos de antes).
- **v58:** fila única de decisões em Entregas pendentes — bloqueando hoje primeiro, ordem congelada na sessão (item novo entra no fim com aviso), cartão com contexto ("com esta, fecha hoje ✓", observação, idade), scroll ancorado, aprovar em 1 toque com Desfazer (janela de graça de 5s antes de gravar), cadastros na mesma fila, aprovadas de hoje recolhidas; Hoje do admin ganha bloco compacto de pendências (atalho, sem aprovar inline).
- **v58:** Liderança vira lista única por risco com ação no rodapé do bloco + barra de cópias do dia com prévia + meta sugerida com evidência (mediana/taxa) + checklist Abertura de domingo/Fechamento de sábado (marcação só na tela); Números da semana vira consulta pura (totais e tabela recolhidos, pendências do Comando mudaram pra Liderança).
- **v57 (2026-12-19):** Pacote 3 do painel de abas — herói "Falta hoje" único (helper `faltaEntregar()`): falta confirmada + projeção com pendente, relógio só a partir das 19h, aviso de rejeição visível; mesmo bloco no Hoje e no Registrar.
- **v57:** Registrar enxuto — detalhe de hoje e últimas entregas em `<details>`; pós-envio com selo "⏳ Aguardando aprovação — ainda não contou" + "Corrigir esta entrega"/"Ver minhas entregas"; aprovada sem botão Editar ("Aprovada — pra corrigir, chama um oficial"); botão "Enviar entrega" com subtexto.
- **v57:** faixa da semana no Hoje (7 dias, 5 estados, dia passado tocável com detalhe) + botão "Ver semanas anteriores"; Minhas entregas com resumo coerente com o herói.

- **v56 (2026-12-19):** Pacotes 0+1+2 do painel de abas — bug do aviso de entrega corrigido, fichas filtradas por permissão no banco (membro comum só vê o público dos outros), códigos de entrada mascarados, prévia antes de copiar texto pro grupo e confirms nomeados no destrutivo.
- **v56:** registro único de navegação (menu/barra/badges derivam de uma lista) + smoke de ids no verificar.py; barra por frequência (Aprovar entra pro admin, Registro sai e vira card "Falta seu ID" no Hoje).
- **v56:** onda 1 de nomes (Hoje, Minhas entregas, Entregas pendentes, Minha ficha), topo de 1 linha, três pesos de cartão, bento do admin "Fecharam hoje X/Y · N travando" com minis tocáveis e linha "Você" fixa no Ranking.
