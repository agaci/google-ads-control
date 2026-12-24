# Fase 1: a sincronização e a vigia das conversões

A primeira parte da fase 1 (24/12/2026). Os ecrãs passam a ler da nossa BD, e uma vigia olha todos os dias para o que
falhou de 3 a 14/12: as conversões a deixarem de entrar na Google sem ninguém dar por isso.

## O worker

É o contentor `yb-gads-worker`, com a mesma imagem da app e outro comando (`worker/index.ts`). No PC corre com
`npm run worker`, ou `npm run worker -- --uma` para uma só volta. Lê a conta real, só para leitura, e escreve na BD
local.

| O quê | Quando | Operações |
|-------|--------|-----------|
| Campanhas, métricas de anteontem a hoje, acções de conversão, diagnóstico dos carregamentos | de hora a hora (`GADS_SYNC_MIN`) | 4 |
| O mesmo, relendo os últimos 30 dias | uma vez por dia | 4 |
| Primeira vez: 400 dias | uma vez | 4 |
| A vigia | de 15 em 15 min, e depois de cada sincronização | 0 |

Dá umas 100 operações por dia, das 2 880 do Explorer. A hora da última tentativa fica na BD, por isso um reinício do
contentor não volta a gastar operações. Um trinco na BD (`trincos`) impede duas sincronizações ao mesmo tempo.

Se abrir a página Ligação à Google, gasta uma operação. As outras páginas não gastam nenhuma.

## O que fica na `yb_gads`

| Colecção | O que tem |
|----------|-----------|
| `campanhas` | o estado de cada campanha: nome, estado, licitação, orçamento, estado principal |
| `diasCampanha` | uma linha por campanha e dia: impressões, cliques, custo, conversões (no dia do clique e no da lead) |
| `accoesConversao` | as acções de conversão e o diagnóstico dos carregamentos da Google |
| `sincronizacoes` | o registo de cada volta: partes, linhas, erros e operações (90 dias) |
| `estado` | a última sincronização boa e a última vigia |
| `alertas` | os alertas: abertos enquanto a condição se mantém, e fechados sozinhos quando ela passa |
| `quota` | as operações gastas por hora (3 dias) |
| `definicoes`, `subscricoes`, `envios` | as Definições dos avisos, os browsers com push e o registo dos envios (90 dias) |

Os totais conferem com a Google. Em 24/12, os últimos 30 dias deram 2 505,80 €, 2 304 cliques, 19 825 impressões e
625,5 conversões, tanto na nossa BD como numa consulta directa.

## Como funciona hoje a importação

- Os cliques e as leads são do dia D.
- Às 03:00 de D+1, a Programação do Google Ads vai buscar o CSV ao dashboard de leads, e carrega-o por volta das 03:30.
- As conversões contam no dia do clique.
- O resumo de carregamentos da Google (Objetivos > Carregamentos > Diagnóstico) chega com quase um dia de atraso.
- Na conta há uma só acção que conta para as Conversões, "Lead Yourbox", do tipo importação de cliques. As outras 12
  ficam de fora da coluna Conversões.

## As regras (`lib/vigia/regras.ts`)

| Chave | Nível | Quando abre |
|-------|-------|-------------|
| `conversoes-a-zero` | crítico | O último dia útil já julgável tem cliques e nenhuma conversão. Um dia só se julga a partir do meio-dia do dia seguinte, e só conta com 20 cliques ou mais, por isso os fins-de-semana ficam de fora. O texto diz quantos dias úteis seguidos estão assim. |
| `conversoes-abaixo` | aviso | Os 3 últimos dias úteis têm menos de 40 % da taxa de conversão habitual, a dos dias úteis do mês anterior. |
| `carregamento-parado:<acção>` | crítico | A Google não regista um carregamento da acção que conta há mais de 80 h. Esse limite cobre o fim-de-semana e o atraso do resumo. |
| `carregamento-estado:…` | aviso | O diagnóstico da Google está em "Precisa de atenção" ou "Sem carregamentos recentes". |
| `carregamento-erros:…` | aviso | A Google rejeitou parte das conversões. O texto diz o erro e a percentagem. |
| `carregamento-falhou:…` | crítico | No último carregamento, a Google rejeitou as conversões todas. |
| `sem-accao-principal` | crítico | Nenhuma acção activa conta para a coluna Conversões. |
| `csv-sem-pedido` | crítico | O registo do dashboard de leads (`conversionExportLog`) não tem nenhum pedido da Programação há mais de 30 h. |
| `csv-erro` | crítico | O último pedido da Programação recebeu um erro. |
| `csv-vazio` | aviso | O ficheiro saiu sem linhas depois de um dia útil. |
| `sync-parada` | aviso | Há mais de 3 h que não há uma sincronização boa, por isso os números estão velhos. |

Os limites de origem estão em `CONFIG_VIGIA` e mudam-se nas Definições. Os testes, em `tests/unit/vigia.test.ts`, reconstroem o caso de 3 a 14/12 e os
fins-de-semana.

O dashboard de leads continua com o alerta dele, por email às 06:00. Esta vigia não o substitui: junta o lado da Google
e os números.

## Os avisos (`lib/avisos/`)

Depois de cada volta da vigia, o worker manda por email e por push:

- os alertas que abriram e ainda não foram avisados: um só email com todos, e um push por alerta;
- os críticos que continuam abertos, de 24 em 24 h (`lembrarHoras`);
- os que se resolveram, se tinham sido avisados ("Resolvido: …"). O push substitui o do mesmo alerta.

Quem recebe escolhe-se na página Definições:

- **Email**: os administradores da Yourbox marcados.
  - Em cada envio confirma-se na weby que cada um continua administrador.
  - Sai pelo `MAIL_URL`, o mesmo da Yourbox. Sem ele, fica só no registo do worker, como em desenvolvimento.
- **Push**: cada pessoa activa no seu browser, com "Receber os alertas neste browser".
  - As chaves VAPID e a lista dos browsers são desta app (`definicoes` e `subscricoes`), com o service worker
    `public/sw-avisos.js`. Um browser subscrito na Yourbox não serve para `ads.yourbox.pt`.
  - O código do Web Push é o da yourbox-next, copiado com os testes dela para `lib/avisos/webpush.ts`.
- **Aviso de teste**: vai só para quem carrega no botão.
- **Limites da vigia**: também se mudam aqui.

Se ninguém estiver escolhido, não se marca nada. Quando alguém se juntar, recebe os alertas que estiverem abertos.

Cada envio fica em `envios` (90 dias) e aparece em Definições. Com `AVISOS_ENVIO=desligado` no ambiente, não sai nada.

O email usa o nodemailer 11.1.0. A versão da yourbox-next, a 7.0.13, tem falhas conhecidas no `npm audit` (uma alta).

## O que falta

- **Páginas** de campanhas, palavras-chave, termos de pesquisa, e de hora × dia da semana.
- **Histórico de alterações** (`change_event`): quem mudou o quê na conta, como pausar uma campanha ou mudar um orçamento.
