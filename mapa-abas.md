# Mapa de abas do DEAD FARM (vivo)

Registro de navegação do site. A fonte da verdade no código é a lista `NAVEGACAO`
em `semana1-patentes-codigos/app.js` — menu, barra inferior e badges derivam dela.
Este mapa espelha a lista pra leitura humana. **Mudou a lista? Atualiza este mapa**
(o `scripts/verificar.py` cobra: todo id do registro precisa aparecer aqui).

Regras que não mudam: ids `painel-*` nunca são renomeados (só rótulo/grupo/ordem);
seguidor só vê o Início vazio; meta nunca muda sozinha; função preservada só entra
com ordem explícita do dono, absorvendo uma superfície atual.

## Registro de navegação (v56)

| id | Rótulo (menu) | Curto (barra) | Grupo | Barra | Permissão | Badge |
|---|---|---|---|---|---|---|
| `painel-ranking` | Hoje | Hoje | Farm | membro 1 · liderança 1 · admin 1 | — (membro aprovado) | — |
| `painel-registrar` | Registrar | Registrar | Farm | membro 2 · liderança 2 | só membro (admin não entrega) | — |
| `painel-historico` | Minhas entregas | Entregas | Farm | membro 3 | só membro | — |
| `painel-semanas` | Semanas anteriores | Semanas | Farm | — | — | — |
| `painel-registro` | Minha ficha (Fichas p/ gerente) | Ficha | Clã | — (card "Falta seu ID" no Hoje) | — | id ("!" sem ID) |
| `painel-resumo` | Resumo do clã | Resumo | Comando | — | `relatorios_ver` | — |
| `painel-lideranca` | Liderança | Liderança | Comando | liderança 4 · admin 3 | liderança (`farm_aprovar_entregas` ou `membros_gerenciar`) | — |
| `painel-aprovar-entregas` | Entregas pendentes (n) | Aprovar | Comando | liderança 3 · admin 2 | `farm_aprovar_entregas` | entregas |
| `painel-aprovacoes` | Aprovações | Aprovações | Comando | — (badge no Mais) | `aprovacoes_membros` | cadastros |
| `painel-metas` | Metas | Metas | Comando | — | `farm_metas` | — |
| `painel-lideres` | Comando | Comando | Comando | — | `farm_oficiais` | — |
| `painel-permissoes` | Patentes e permissões | Patentes | Comando | — | `permissoes_gerenciar` ou `patentes_gerenciar` | — |
| `painel-historico-geral` | Entregas da semana | Entregas | Comando | — | `farm_aprovar_entregas` ou `relatorios_ver` | — |
| `painel-inicio` | Início | Início | Clã | — (seguidor não tem barra) | exceção: seguidor | — |

Barra inferior por papel (máx. 5, rótulo ≤10 caracteres, item ativo com pílula):

- **Membro:** Hoje · Registrar · Entregas · Mais
- **Membro com liderança:** Hoje · Registrar · Aprovar (n) · Liderança · Mais
- **Admin:** Hoje · Aprovar (n) · Liderança · Mais
- **Seguidor:** sem barra

"Mais" soma o resto dos badges (cadastros pendentes + ID faltando) e some quando zera.
Exceções declaradas de `mostrarPainel`: `painel-inicio` (seguidor) e `painel-registrar`
durante uma edição em andamento. Origens de edição válidas: `painel-historico`,
`painel-historico-geral`, `painel-aprovar-entregas` (contrato de edição).

## Checklist de celular (a cada pacote)

- [ ] 360px, 390px e 420px: nada transborda, nada desalinha (print do dono no iPhone manda)
- [ ] PWA instalado: barra inferior visível, safe-area ok, atualização entra sozinha
- [ ] Conta membro: Hoje → Registrar → Minhas entregas em ≤3 toques; falta de hoje igual em toda tela
- [ ] Conta admin: Aprovar na barra com badge certo; aviso de entrega nova abre a fila
- [ ] Conta seguidor: só Início vazio, sem barra, sem dados
- [ ] Editar entrega e receber atualização ao vivo no meio: nada do que foi digitado se perde
- [ ] `python3 scripts/verificar.py` → "LIBERADO pra publicar" (smoke de ids verde)

## Futuro (onde cada função preservada mora quando o dono ordenar)

- **Membros/fãs (S2):** seção dentro de Fichas, absorvendo "Seguidores" de Aprovações.
- **Advertências (S3):** membro vê as suas na Minha ficha; Comando gere em Gestão.
- **Formulário administrativo + Relatórios (S4):** Relatórios absorve Resumo do clã + tabela de membros.
- **CR (S5):** grupo Recrutamento nasce aqui. Decisão pendente: vagas públicas quebrariam "seguidor só vê Início vazio"?
- **CNC (S6):** reusa o formulário de ficha de Fichas — proibido segundo formulário.
- **Hub Comando (Pacote 6, opcional):** Liderança + Resumo fundem só se o Pacote 4 não bastar; Aprovar nunca entra no hub.
- Regra de entrada: menu do admin nunca passa de ~12 itens; cada função nova absorve uma superfície atual.

## Changelog

- **v58 (2026-12-19):** Pacote 4 do painel de abas — cálculo único "clã hoje" (`calcularClaHoje()`): bento, badges, pendências, Resumo e Liderança leem os mesmos números (fecharam/travando/falta idênticos aos de antes).
- **v58:** fila única de decisões em Entregas pendentes — bloqueando hoje primeiro, ordem congelada na sessão (item novo entra no fim com aviso), cartão com contexto ("com esta, fecha hoje ✓", observação, idade), scroll ancorado, aprovar em 1 toque com Desfazer (janela de graça de 5s antes de gravar), cadastros na mesma fila, aprovadas de hoje recolhidas; Hoje do admin ganha bloco compacto de pendências (atalho, sem aprovar inline).
- **v58:** Liderança vira lista única por risco com ação no rodapé do bloco + barra de cópias do dia com prévia + meta sugerida com evidência (mediana/taxa) + checklist Abertura de domingo/Fechamento de sábado (marcação só na tela); Números da semana vira consulta pura (totais e tabela recolhidos, pendências do Comando mudaram pra Liderança).
- **v57 (2026-12-19):** Pacote 3 do painel de abas — herói "Falta hoje" único (helper `faltaEntregar()`): falta confirmada + projeção com pendente, relógio só a partir das 19h, aviso de rejeição visível; mesmo bloco no Hoje e no Registrar.
- **v57:** Registrar enxuto — detalhe de hoje e últimas entregas em `<details>`; pós-envio com selo "⏳ Aguardando aprovação — ainda não contou" + "Corrigir esta entrega"/"Ver minhas entregas"; aprovada sem botão Editar ("Aprovada — pra corrigir, chama um oficial"); botão "Enviar entrega" com subtexto.
- **v57:** faixa da semana no Hoje (7 dias, 5 estados, dia passado tocável com detalhe) + botão "Ver semanas anteriores"; Minhas entregas com resumo coerente com o herói.

- **v56 (2026-12-19):** Pacotes 0+1+2 do painel de abas — bug do aviso de entrega corrigido, fichas filtradas por permissão no banco (membro comum só vê o público dos outros), códigos de entrada mascarados, prévia antes de copiar texto pro grupo e confirms nomeados no destrutivo.
- **v56:** registro único de navegação (menu/barra/badges derivam de uma lista) + smoke de ids no verificar.py; barra por frequência (Aprovar entra pro admin, Registro sai e vira card "Falta seu ID" no Hoje).
- **v56:** onda 1 de nomes (Hoje, Minhas entregas, Entregas pendentes, Minha ficha), topo de 1 linha, três pesos de cartão, bento do admin "Fecharam hoje X/Y · N travando" com minis tocáveis e linha "Você" fixa no Ranking.
