# Fase 1: a sincronização, a vigia das conversões e as páginas da conta

A primeira parte da fase 1 (24/12/2026). Os ecrãs passam a ler da nossa BD, e uma vigia olha todos os dias para o que
falhou de 3 a 14/12: as conversões a deixarem de entrar na Google sem ninguém dar por isso.

## O worker

É o contentor `yb-gads-worker`, com a mesma imagem da app e outro comando (`worker/index.ts`). No PC corre com
`npm run worker`, ou `npm run worker -- --uma` para uma só volta. Lê a conta real, só para leitura, e escreve na BD
local.

Cada volta faz 12 consultas, e cada uma gasta 1 operação:

- o estado de agora das campanhas, dos grupos de anúncios, das palavras-chave e dos anúncios;
- as métricas por dia das campanhas, das palavras-chave, dos termos de pesquisa e dos anúncios;
- as métricas por hora;
- o histórico de alterações;
- as acções de conversão e o diagnóstico dos carregamentos (2 consultas).

O que muda de uma volta para outra é quantos dias se lêem:

| Volta | Quando | Dias lidos |
|-------|--------|------------|
| Da hora | de hora a hora (`GADS_SYNC_MIN`) | de anteontem a hoje (as alterações, os 2 últimos dias) |
| Longa | uma vez por dia | os últimos 30 dias (as alterações, 29) |
| Inicial | na primeira volta de cada parte | 400 dias; 90 nos termos e nas horas, que têm muitas linhas; 29 nas alterações, porque a Google só guarda 30 dias |

A vigia corre de 15 em 15 minutos e depois de cada sincronização, sem gastar operações.

Uma parte nova (como as palavras-chave, que se juntaram depois) faz a sua leitura inicial na primeira volta, seja qual
for o tipo da volta (`estado.iniciadas`).

Dá umas 300 operações por dia, das 2 880 do Explorer. A hora da última tentativa fica na BD, por isso um reinício do
contentor não volta a gastar operações. Um trinco na BD (`trincos`) impede duas sincronizações ao mesmo tempo.

Se abrir a página Ligação à Google, gasta uma operação. As outras páginas não gastam nenhuma.

## O que fica na `yb_gads`

| Colecção | O que tem |
|----------|-----------|
| `campanhas` | o estado de cada campanha: nome, estado, licitação, orçamento, estado principal |
| `diasCampanha` | uma linha por campanha e dia: impressões, cliques, custo, conversões (no dia do clique e no da lead) |
| `grupos`, `palavras` | o estado de agora dos grupos de anúncios e das palavras-chave (correspondência, estado, índice de qualidade) |
| `diasPalavra`, `diasTermo` | por dia: cada palavra-chave, e cada termo de pesquisa com a palavra que o activou |
| `anuncios`, `diasAnuncio` | os anúncios (títulos e descrições com o desempenho de cada um, aprovação, força) e as métricas por dia |
| `horasCampanha` | por campanha, dia e hora (o mapa de calor de Hora e dia) |
| `alteracoes` | o histórico de alterações da conta, com o antes e o depois de cada campo. Não se apaga: a Google só guarda 30 dias |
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
- Às 03:27 de D+1, a Programação do Google Ads vai buscar o CSV ao dashboard de leads, e carrega-o por volta das 03:31.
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
| `anuncios-reprovados` | aviso | Há anúncios activos reprovados, em grupos e campanhas activos. Um anúncio reprovado deixa de aparecer. |
| `campanha-limitada:<id>` | aviso | A Google diz que uma campanha activa está limitada pelo orçamento. |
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

## As páginas da conta

Todas lêem da nossa BD e não gastam operações.

| Página | O que mostra |
|--------|--------------|
| Campanhas | Todas as campanhas, também as que estão em pausa, com o estado que o Google Ads mostra e porquê (por exemplo, "limitada pelo orçamento"). Por baixo de cada campanha, os grupos de anúncios, com as métricas somadas das palavras-chave. |
| Palavras-chave | A correspondência, o estado, o índice de qualidade e as métricas. Há um filtro para as que gastam sem converter, e a lista das activas sem nenhuma impressão. |
| Termos de pesquisa | Cada termo, com as palavras-chave que o activaram. O filtro "candidatos a negativa" mostra os que tiveram 2 cliques ou mais, nenhuma conversão e ainda não são negativas. Também se pode procurar por texto. |
| Hora e dia | O mapa de calor dia da semana × hora, com a média por dia. Uma só cor, mais escura quanto maior o valor. Os totais ficam nas margens, e há uma tabela com todos os números. |
| Anúncios | Os anúncios adaptáveis, com a aprovação, a força, as métricas e o desempenho de cada título e descrição (Melhor, Bom, Fraco). Por omissão só aparecem os que podem ser mostrados, ou os que tiveram impressões. |
| Alertas | Os alertas abertos, os que se fecharam nos últimos 90 dias (quanto tempo duraram, se foram avisados) e o que a vigia procura. |
| Histórico de alterações | Quem mudou o quê, quando e por onde (o site, o Editor, as recomendações, uma regra automática), com o antes e o depois. |

Os períodos são os do Google Ads: "últimos N dias" acaba ontem. Os termos e as horas só vão até 90 dias para trás.

## O que falta

A fase 1 está completa. Ficam para a fase 2 as alterações com segurança: pausar e activar, orçamentos, negativas a
partir dos termos e horários, sempre com pré-visualização e registo (`docs/estudo-inicial.md`, secção 6).
