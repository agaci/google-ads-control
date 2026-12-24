# google-ads-control: estudo inicial

Estado: estudo e perguntas, antes de escrever código (24/12/2026). Nada está decidido enquanto as perguntas do fim não
tiverem resposta.

Objectivo: uma app à parte para acompanhar e controlar as campanhas Google Ads da Yourbox, no estilo do backoffice da
yourbox-next, num contentor Docker no servidor do comgo, com um link a partir do dashboard da Yourbox.

## 1. Ponto de partida: o que já existe

### A conta e a campanha

Visto em `C:\projetos\dashboard-leads-control\app-dashboard-leads-control` (`GCLID_CONVERSOES.md`,
`diagnostico-quebra-leads-2026-12-14.md`):

- Conta Google Ads `244-927-7323 Yourbox Lda`.
- Campanha principal: "Search - URGENTE - Jan2024", 85 €/dia, licitação "Maximizar as conversões", de segunda a sexta,
  das 08:00 às 22:00, em 41 localizações (Lisboa, Porto, Setúbal…).
- As conversões chegam por **importação offline**. O site envia o gclid por beacon para `leads.comgo.pt/api/attribution`,
  e o Google vai buscar todos os dias um CSV a `leads.comgo.pt/api/conversions/export` (Programação do Google Ads). Só uma
  acção de conversão está viva ("Lead Yourbox"); as outras 9 estão a zero.

### O incidente de 14/12/2026, que mostra para que serve esta app

Desde 03/12, a importação programada falhava todas as noites com "Ficheiro não encontrado". O Google deixou de receber
conversões. A licitação inteligente ficou sem sinal, e a 14/12 a campanha caiu para cerca de 10 impressões por dia (o
normal era 700 a 1 400). Gastaram-se cerca de 1 000 € e houve mais de 800 cliques antes de alguém dar por isso.

Um painel que olhasse todos os dias para três sinais teria avisado no primeiro dia: conversões a zero com gasto, a
importação falhada e as impressões abaixo do habitual. **A vigilância é a primeira coisa que esta app deve fazer bem.**

Nota do diagnóstico que fica como regra: não mexer na licitação nem no CPA alvo sem conversões a entrar. Já houve uma
vez em que baixar o CPA alvo fez cair as conversões cerca de 60 %.

### A yourbox-next (o modelo técnico e visual)

- Next.js 16.4, React 19.3, TypeScript, driver `mongodb` 7.7 directo (sem Mongoose), sem Tailwind. Node 22.
- CSS: o backoffice usa o CSS compilado do Meteor (`public/meteor-estilo.css`, 1,4 MB, Bootstrap 3 e o tema) mais as
  correcções (`public/correcoes-meteor.css`). As páginas novas usam o YourBox Design System: os tokens `--ds-*` em
  `app/globals.css` e as classes `.ds-*` (cartões, pills, tabelas, stats…), documentados em
  `C:\projects\yourbox-meteor\docs\design-system.md`. Fonte Roboto, verde `#bed62f` e azul-tinta `#122549`.
- Deploy: `deploy/comgo/docker-compose.yml` (projecto `yb-teste`). A imagem compila no servidor a partir do git. Os
  contentores são publicados pelo túnel da Cloudflare (rede externa `tunel`) e o Mongo 4.4 está na rede `interna`.
  Portas já ocupadas: 3000 (Meteor), 3100 (app), 3200 (motor) e 3300 (espelho).
- Regras herdadas, que esta app também segue: prazos em todas as chamadas à BD e a serviços externos; as rotas nunca
  respondem 502 nem 504 (a Cloudflare troca-as pela página de erro dela); ligar por `_id`, nunca por nomes; o login no
  formato do Meteor; nunca ligar à BD de produção em desenvolvimento; textos em português de Portugal.

## 2. O acesso à Google Ads API (verificado a 24/12/2026)

Mudou muito em 2026. O que vale hoje:

- **Os developer tokens acabaram a 09/09/2026.** O nível de acesso é dado ao **projecto Google Cloud** que gera as
  credenciais. O cabeçalho `developer-token` é ignorado e vai passar a ser recusado numa versão futura: não o usamos.
- **Não é preciso conta de gestor (MCC)** para gerir as próprias contas. Só é preciso para gerir muitas contas: uma
  conta de serviço chega a 20 contas Google Ads.
- **Autenticação recomendada: conta de serviço.** Cria-se no Google Cloud, e o email dela entra como utilizador na conta
  Google Ads (Administrador > Acesso e segurança > Utilizadores). Não depende de nenhuma pessoa nem de tokens que
  expiram. Pode pedir aprovação de um segundo administrador da conta.
- Níveis de acesso (operações por 24 h, em janela deslizante):

| Nível | Produção | Como se obtém | Limitações |
|-------|----------|---------------|------------|
| Test | não | ao activar a API | só contas de teste |
| Explorer | 2 880 | pedido na consola, revisão automática | sem Planeador de Palavras-chave, faturação, gestão de utilizadores nem criação de contas |
| Basic | 15 000 | verificação da marca do projecto e depois o pedido (revisão automática, em minutos) | — |
| Standard | ilimitado | auditoria manual (~10 dias úteis) | desnecessário para nós |

  Uma pesquisa (`search` ou `searchStream`) conta como uma operação; numa escrita, conta cada item alterado. O Explorer
  chega para começar. O Basic convém para o Planeador de Palavras-chave e para os avisos da faturação.
- Versões: a actual é a **v26** (v26.3, de 09/12/2026). Cada versão principal dura cerca de um ano (a v26 acaba em
  novembro de 2027, e a v27 sai em janeiro de 2027). A versão fica numa constante, e muda-se uma vez por ano com a
  ajuda das notas da versão.

Fontes: [developer token](https://developers.google.com/google-ads/api/docs/api-policy/developer-token),
[níveis de acesso](https://developers.google.com/google-ads/api/docs/api-policy/access-levels),
[contas de serviço](https://developers.google.com/google-ads/api/docs/oauth/service-accounts),
[datas de fim](https://developers.google.com/google-ads/api/docs/sunset-dates).

## 3. O que estas plataformas fazem

O que é normal em ferramentas como Optmyzr, Opteo, Adalysis ou TrueClicks, e o que cada coisa vale para a Yourbox
(**A** = essencial, **B** = útil, **C** = mais tarde ou talvez nunca).

### Ver (leitura)

| Área | O que mostra | Valor |
|------|--------------|-------|
| Visão geral | impressões, cliques, CTR, CPC, custo, conversões, CPA, taxa de conversão, parcela de impressões (perdida por orçamento e por classificação); período contra período; gráfico por dia | A |
| Campanhas | estado, orçamento, estratégia de licitação, alvo, métricas, "limitada por…" | A |
| Grupos de anúncios e palavras-chave | correspondência, estado, CPC máximo, Índice de Qualidade e os três componentes (CTR esperado, relevância, página de destino) | A |
| **Termos de pesquisa** | o que as pessoas escreveram de facto, com custo e conversões; daqui saem as palavras novas e as negativas. É a rotina com mais retorno numa conta de Search | A |
| Negativas | por campanha, por grupo e listas partilhadas | A |
| Anúncios (RSA) | títulos e descrições, força do anúncio, desempenho de cada recurso, reprovações | A |
| Recursos | sitelinks, frases de destaque, chamada, imagens | B |
| Hora e dia | mapa de calor hora × dia da semana (cliques, conversões, CPA), para afinar o horário das 08:00–22:00 | A |
| Geografia e dispositivos | desempenho por zona e por dispositivo | B |
| Histórico de alterações | quem mudou o quê e quando (`change_event`, últimos 30 dias); guardado na nossa BD para não se perder | A |
| Conversões | acções de conversão, estado, atraso das conversões, estado das importações | A |
| Recomendações do Google | índice de optimização e recomendações (aplicar ou dispensar) | B |
| Orçamento e ritmo | gasto do mês contra o planeado, projecção para o fim do mês | A |
| Leilão (concorrentes) | **não está na API**; só no site do Google Ads | — |

### Mexer (escrita)

| Acção | Valor |
|-------|-------|
| Pausar e activar campanhas, grupos, palavras e anúncios | A |
| Mudar orçamentos | A |
| Juntar negativas a partir dos termos de pesquisa (um clique, com escolha de correspondência e nível) | A |
| Juntar palavras-chave a partir dos termos | A |
| Horário da campanha e ajustes por hora e dispositivo | B |
| Estratégia e alvos de licitação (CPA, ROAS), com aviso do período de aprendizagem | B |
| Editar e criar anúncios RSA | B |
| Localizações | B |
| Criar campanhas de raiz | C (mais seguro no site do Google ou no Google Ads Editor) |
| Experiências (rascunhos e testes A/B) | C |

### Automatizar

| O quê | Valor |
|-------|-------|
| **Alertas**: conversões a zero com gasto, importação falhada, impressões ou cliques abaixo do habitual para o dia e a hora, campanha limitada pelo orçamento, anúncio reprovado, acção de conversão com erro, gasto acima do ritmo | A |
| Relatório semanal por email | B |
| Regras (por exemplo, "pausar a palavra com mais de X € e 0 conversões em 30 dias"): começam por **propor**, como o agente da operação, e só escrevem depois de combinado | B |
| IA (Claude): ler os termos de pesquisa e propor negativas, propor títulos de anúncios, explicar uma quebra. Propõe sempre, nunca aplica sozinha | B |
| Planeador de palavras-chave (volumes, ideias); precisa do nível Basic | C |

## 4. O que nenhuma ferramenta de fora faz: ligar ao negócio

O Google só sabe que houve uma "lead". Nós sabemos se essa lead virou cliente, quantos serviços fez e qual foi a margem
(`price - driverPrice`). Com isso dá para ver, **por campanha, palavra-chave e termo de pesquisa**:

custo → leads → clientes → serviços → faturação → margem → CAC real (custo por cliente), ROAS real, payback

Peças necessárias:

1. **gclid → clique.** O `click_view` diz a campanha, o grupo e a palavra de cada gclid. Só se consulta um dia de cada
   vez e só cobre os últimos 90 dias: a app guarda-o todos os dias na nossa BD.
2. **Lead → cliente.** As leads estão nas `messages` (pelo telefone, como faz o dashboard de leads) e a atribuição nas
   `attributions`. Falta confirmar a BD em que o `leads.comgo.pt` escreve hoje.
3. **Cliente → serviços.** `services` e `servicesHistory` (`usersClient.id`).
4. **Devolver ao Google o que vale de facto.** Enviar as conversões pela API (`UploadClickConversions`), em vez do CSV da
   Programação: a resposta e os erros chegam no momento, e acaba-se o "Ficheiro não encontrado" em silêncio. Os ajustes
   (`ConversionAdjustmentUpload`) servem para subir o valor quando a lead vira cliente. As **conversões otimizadas para
   leads** (email ou telefone em hash SHA-256) apanham as leads sem gclid. Com valores reais, pode passar-se um dia a
   "Maximizar o valor das conversões".

Isto mexe no que o dashboard de leads faz hoje: é preciso decidir quem fica com as conversões (pergunta 6).

## 5. Arquitectura proposta

- **App**: Next.js 16.4, React 19.3, TypeScript e driver `mongodb` 7.10, a mesma base da yourbox-next, com as versões que
  já trazem as correcções de segurança (secção 7). Porta 3400.
- **Google Ads API por REST, com `fetch` e sem biblioteca**, como o login Google e o Web Push da yourbox-next:
  `googleAds:searchStream` com GAQL para ler e `…:mutate` para escrever. O token da conta de serviço é um JWT assinado
  com o `crypto` do Node. Com prazo em todas as chamadas e repetição com espera nos erros de quota. Os valores chegam
  em micros (÷ 1 000 000) e as datas no fuso da conta.
- **Worker** (a mesma imagem com outro comando, como o `yb-monitor`): a sincronização periódica, os alertas, o
  `click_view` diário e, mais tarde, o envio das conversões. O ecrã lê da nossa BD, que é rápido e não gasta quota.
  Depois de uma escrita, a app relê ao vivo o que mudou. Orçamento de quota no Explorer: 30 consultas a cada 30 min dão
  cerca de 1 440 operações por dia, metade das 2 880.
- **Avisos de dados**: as métricas chegam com umas 3 h de atraso, e as conversões contam no dia do clique. Por isso, os
  últimos dias aparecem sempre como incompletos, com essa marca no ecrã, para ninguém tirar conclusões de dados a meio.
- **BD**: uma base própria (`yb_gads`) no Mongo do comgo, fora da `weby` (como a `yb_monitor`, não vai para o espelho).
  A app só lê da `weby`: os `users` para o login e, na fase 3, as leads, os clientes e os serviços.
- **Entrada pelo dashboard da Yourbox**: um item no menu do backoffice chama uma rota da yourbox-next. Essa rota gera
  uma senha assinada (HMAC, 60 s, uso único) e redirige para `ads.yourbox.pt/entrar?t=…`. A app confere a senha e abre
  uma sessão própria. Nunca passa o token de sessão da Yourbox num URL. Opcional: o login directo com o email e a
  password da Yourbox (o mesmo formato do Meteor). O acesso é só para administradores, ou para uma permissão nova.
- **Docker**: um `Dockerfile` como o da yourbox-next e um compose neste repositório, que entra nas redes `tunel` e
  `yb-teste_interna` (externas). Contentores `yb-gads` (app) e `yb-gads-worker`, com `mem_limit` e o mesmo `logging`.
  O subdomínio passa pelo túnel da Cloudflare.

### Escrever sem estragar

- Cada escrita segue quatro passos: **pré-visualização** (`validateOnly: true`, que o Google valida sem aplicar), depois
  o ecrã de confirmação com o antes e o depois, depois o envio, e por fim o registo na nossa BD (quem, quando, o quê,
  antes, depois, resposta do Google).
- Travões: orçamento diário máximo configurável; uma subida acima de X % pede segunda confirmação; mudar a estratégia ou
  o alvo da licitação mostra o aviso do período de aprendizagem (1 a 2 semanas) e o estado das conversões.
- Nas primeiras fases, nada se escreve sozinho: os alertas e as regras informam e propõem, e as pessoas decidem.

## 6. Fases propostas

0. **Acessos e esqueleto**: projecto Google Cloud, API activada, Explorer, conta de serviço na conta Google Ads;
   repositório git, esqueleto Next com a casca e o estilo, entrada pelo link do dashboard, Docker e subdomínio.
1. **Ver e vigiar**: visão geral, campanhas, grupos, palavras, termos de pesquisa, anúncios, hora × dia, histórico de
   alterações, estado das conversões e os **alertas** do caso de 14/12, por email e push.
2. **Mexer com segurança**: pausar e activar, orçamentos, negativas e palavras a partir dos termos, horários; tudo com
   pré-visualização e registo.
3. **Negócio**: o clique, a lead, o cliente, os serviços e a margem por campanha, palavra e termo; as conversões pela
   API com ajustes de valor e conversões otimizadas.
4. **Mais**: regras automáticas, relatório semanal, sugestões da IA, Planeador de Palavras-chave (Basic), anúncios.

## 7. Decisões (Helder, 24/12/2026)

| # | Pergunta | Decisão |
|---|----------|---------|
| 0 | A importação de conversões voltou a funcionar desde 14/12? | Sim. |
| 1 | Quem administra a conta Google Ads? | O Helder: é ele quem junta a conta de serviço (`docs/fase0-acessos.md`). |
| 2 | Que contas gerir? | Só a da Yourbox. Sem MCC. |
| 3 | Projecto Google Cloud | Um novo, só para esta app. |
| 4 | Ler primeiro ou escrever já? | O que recomendei: a fase 1 só lê e vigia; as alterações chegam na fase 2. |
| 5 | Tipos de campanha | Só Search, por agora. Mais tarde pode haver outros: o código não assume só Search. |
| 6 | Quem envia as conversões à Google? | Deixado à minha escolha (ver abaixo). |
| 7 | IA (Claude) a propor negativas e anúncios | Sim, mas controlada: propõe, e nada se aplica sem aprovação. |
| 8 | Quem usa | Só os administradores da Yourbox. |
| 9 | Entrada | Pelo link do backoffice e também com login directo. |
| 10 | Endereço | `ads.yourbox.pt`. |
| 11 | CSS | B: os tokens e os componentes `ds-*`, numa casca própria, sem o CSS do Meteor. |
| 12 | BD | `yb_gads` no Mongo do comgo, lendo da `weby` só o necessário. |
| 13 | Git | Repositório novo, privado, no GitHub. |
| 14 | Alertas | Por email ou por push, para os administradores que se configurarem para os receber. |

**Pergunta 6, a escolha.** Até à fase 3, o dashboard de leads continua a enviar o CSV: foi reparado há dias e não convém
mexer-lhe. Esta app vigia, pela API, se as conversões estão de facto a entrar na Google, e avisa quando não estão. Na
fase 3, o envio passa para esta app, pela API (`UploadClickConversions`), porque as credenciais e a vigilância já estão
cá e os erros passam a ver-se no momento. As regras de que lead conta e quanto vale (`selectLeads`, `selectEffective`,
`values` no dashboard de leads) continuam a ser dele: esta app pede-lhe a lista. No dia da passagem desliga-se a
Programação do CSV, para nunca haver dois envios.

**Mais decisões (24/12/2026, ao fechar a fase 1).**

- **A ordem.** Instala-se no servidor antes da fase 3. A cópia local da weby tem só 12 leads, de Agosto, e nenhuma com
  gclid; a fase 3 precisa dos dados de produção.
- **A lista das leads.** Na fase 3, o Helder autorizou juntar ao dashboard de leads uma rota só de leitura, protegida
  por segredo, que devolve a esta app as leads com o gclid e a data. Fica num ramo próprio, sem commit até ele rever.

**Segurança das dependências.** O `npm audit` mostrou falhas no `next` até à 16.4.4 (moderadas) e no `mongodb` até à
7.9 (uma crítica). Esta app arrancou já com o `next` 16.4.5 e o `mongodb` 7.10.1, que aceita o MongoDB 4.4 do servidor. A
yourbox-next, em produção, ainda está com o 16.4.3 e o 7.7.0.
