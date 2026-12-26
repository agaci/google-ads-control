# google-ads-control

App à parte para acompanhar e controlar a conta Google Ads da Yourbox (`244-927-7323 Yourbox Lda`). Corre num contentor
Docker no servidor do comgo, ao lado da Yourbox, em `https://ads.yourbox.pt`. Abre-se pelo link do backoffice da
Yourbox ou com login directo. Só para os administradores da Yourbox.

## Ler antes de começar

- `docs/estudo-inicial.md`: o ponto de partida, o que estas plataformas fazem, a arquitectura, as fases e as
  **decisões do Helder** (secção 7).
- `docs/fase0-acessos.md`: o acesso à Google Ads API (conta de serviço, níveis de acesso).
- `docs/entrada-yourbox.md`: o link a partir do backoffice (senha assinada de 60 s) e o que falta fazer na yourbox-next.
- `docs/fase1-vigia.md`: o worker (sincronização de hora a hora), as colecções da `yb_gads`, as páginas e as regras da vigia das
  conversões.
- `docs/fase2-alteracoes.md`: as alterações (pré-visualizar, confirmar, registo), os travões, a conta de teste.
- `docs/fase3-retorno.md`: o retorno real (cliques, leads, clientes, serviços, margem), a rota do dashboard de leads.
- `docs/plano-piloto.md`: as fases 4 a 7 (alterações à mão, conversões com valor, previsão, piloto automático) e as
  decisões do Helder de 26/12/2026.
- `docs/fase5-valor.md`: o valor real dos clientes na Google (a acção "Cliente Yourbox" pela Data Manager API) e as
  decisões do Helder de 26/12/2026.
- `docs/piloto.md`: o piloto automático (a IA lê os resultados, propõe ou aplica conforme o modo, e faz sempre um
  relatório com o que mudou e porquê).
- `deploy/comgo/LEIA-ME.md`: a instalação no servidor.
- Projectos vizinhos (ler; só mexer quando combinado):
  - `C:\projects\yourbox-next`: a plataforma, o modelo técnico e visual (o `CLAUDE.md` dela tem as regras de que
    estas são herdeiras).
  - `C:\projetos\dashboard-leads-control\app-dashboard-leads-control` (`leads.comgo.pt`): captura o gclid e envia as
    conversões offline à Google por CSV (`GCLID_CONVERSOES.md`). Até à fase 3, **é ele que envia as conversões**. Esta
    app só vigia.

## Regras

- **Nunca escrever na weby.** Esta app só lê da BD da Yourbox (`users`; na fase 3, leads e serviços). O que é dela fica
  na `yb_gads`, no mesmo Mongo (fora da weby: não vai para o espelho).
- **Nunca ligar à BD de produção em desenvolvimento.** Usa-se o Mongo 4.4 local da yourbox-next (porta 27018), e a app
  recusa outro host sem `PERMITIR_BD_REMOTA=sim`.
- **A conta Google Ads é real, mesmo em desenvolvimento.** Ler à vontade, dentro da quota. Desde 26/12/2026 a escrita
  está ligada na conta real, no servidor (`PERMITIR_ESCRITA_REAL=sim`). Em desenvolvimento escreve-se só na conta de
  teste. Sempre com pré-visualização (`validateOnly`), confirmação com o antes e o depois, e registo.
- **Nada escreve sozinho, salvo o piloto no modo sozinho** (`docs/piloto.md`): os alertas, as regras e a IA informam e
  propõem; as pessoas decidem. O piloto só aplica sozinho depois de 14 dias em sombra ou aprovação, só o que as regras
  dele deixam (`lib/piloto/regras.ts`), dentro dos limites das Definições e pelo mesmo caminho da escrita à mão.
  Remover campanhas e grupos, os horários, as zonas e os anúncios pedem sempre uma pessoa.
- **Não mexer na licitação nem no CPA alvo sem conversões a entrar** (diagnóstico de 14/12/2026 no dashboard de leads).
- **Uma só fonte para cada acção de conversão.** A "Lead Yourbox" vem do CSV do dashboard de leads; a "Cliente Yourbox"
  (fase 5, secundária) vem desta app, pela Data Manager API. Se a "Lead Yourbox" passar para cá, a Programação do CSV
  desliga-se no mesmo dia.
- **Quota**: no nível Explorer há 2 880 operações por 24 h (cada consulta conta uma; cada item alterado conta um). O
  ecrã deve ler da nossa BD; ao vivo, só quando se pede ou depois de uma escrita.
- **Prazos em todas as chamadas** à BD e à Google. As rotas nunca respondem 502 nem 504 (a Cloudflare troca-as pela
  página de erro dela): BD ou Google sem resposta → 503.
- Os POST verificam a origem (`origemValida`, `lib/http.ts`).
- Os componentes `'use client'` não importam nada que importe `lib/db.ts`.
- Textos em português de Portugal, sem emojis nos emails. Instruções para o Helder: passo a passo, numeradas. Nunca
  pedir passwords nem chaves no chat.

## Técnico

- Next.js 16.4, React 19.3, TypeScript, driver `mongodb` 7.10 directo. Node 22 (`C:\Program Files\nodejs`; no Git Bash
  desta máquina pode ser preciso `export PATH="/c/Program Files/nodejs:$PATH"`).
- `npm run dev` → http://localhost:3400. Configuração em `.env.local` (copiar de `.env.example`). `npm test`,
  `npm run typecheck`. Se o `npm test` falhar em todos os ficheiros com "Cannot read properties of undefined (reading
  'config')" antes de correr qualquer teste: é do ambiente e aparece depois de mudar código (a causa não se encontrou).
  O que costuma resolver: correr a partir de `cd C:/projetos/Google-Ads` (C maiúsculo), correr primeiro um ficheiro só,
  ou parar o `next dev`.
- O `npm install` do zero falhou com "Cannot read properties of null (reading 'edgesOut')" (erro do npm 10). O
  `package-lock.json` partiu do da yourbox-next; ao juntar dependências, `npm install <pacote>`.
- Estilo: os tokens e as classes `.ds-*` do YourBox Design System, copiados para `app/globals.css` (sem o CSS do
  Meteor). A casca é `.gc-*` (`app/_casca`). Antes de inventar uma classe, ver se existe no design system
  (`C:\projects\yourbox-meteor\docs\design-system.md`).
- Google Ads API por REST, sem biblioteca (`lib/gads/`): `pesquisar(gaql)` em `api.ts`, a conta de serviço em
  `conta.ts`. A versão está em `VERSAO_API`: muda uma vez por ano (a v26 acaba em novembro de 2027). Os int64 (ids e
  custos em micros) chegam em texto: `deMicros()`. Cada pedido soma uma operação em `quota` (`lib/gads/quota.ts`).
- O worker (`worker/index.ts`, junto pelo rolldown em `.worker/worker.mjs`): `npm run worker`, ou
  `npm run worker -- --uma` para uma volta. Sincroniza para a `yb_gads` (`lib/sync/`) e corre a vigia (`lib/vigia/`).
  As páginas lêem da BD; só a Ligação à Google vai à Google ao vivo. As regras da vigia são puras (testes com datas
  fixas); as datas andam no fuso da conta (`lib/tempo.ts`, Europe/Lisbon).
- Os avisos (`lib/avisos/`): email pelo `MAIL_URL` (nodemailer 11) e Web Push sem biblioteca (copiado da yourbox-next),
  para quem estiver escolhido nas Definições. Sem `MAIL_URL`, os emails ficam só no registo. Com `AVISOS_ENVIO=desligado`,
  não sai nada.
- As zonas e os horários das campanhas (fase 4): `lib/sync/criterios.ts` (puro; colecções `criteriosCampanha`, de hora
  a hora, e `geo`, as zonas de Portugal, de mês a mês). Os nomes da Google vêm em inglês e sem acentos.
- A escrita (fases 2 e 4, `lib/escrita/`): `accoes.ts` (puro: os pedidos, o plano, os travões), `executar.ts` (prever com
  validateOnly, aplicar, registo em `escritas`), `guarda.ts` (só conta de teste, salvo `PERMITIR_ESCRITA_REAL=sim`).
  `mutar()` nunca se chama sem `exigirEscrita()`. A conta de teste corre à parte: `npm run teste:dev` (porta 3401, BD
  `yb_gads_teste`, `.env.teste.local`, conta 505-885-2141) e `npm run teste:worker`; `npm run teste:preparar` cria lá as campanhas
  de ensaio e `npm run teste:ensaio` passa cada alteração pelo caminho completo e desfaz (correr depois de mexer na escrita).
- As conversões dos clientes (fase 5, `lib/conversoes/`): `escolher.ts` (puro: os clientes novos com margem, os
  ajustes), `datamanager.ts` (a Data Manager API por REST, âmbito `auth/datamanager`; a Google Ads API já não aceita
  conversões offline de integrações novas), `enviar.ts` (no worker, depois do retorno: sempre a pré-visualização, e o
  envio a sério só com `CONVERSOES_ENVIO=ligado`; colecções `conversoesEnviadas` e `pedidosConversoes`). Testes em
  `tests/unit/conversoes.test.ts`.
- O piloto (`lib/piloto/`): `config.ts` (puro, as Definições), `regras.ts` (puro: o que se faz com cada proposta),
  `dados.ts` (o que vai para a IA, da nossa BD), `ia.ts` (a Claude pela API da Anthropic, com o SDK
  `@anthropic-ai/sdk`, resposta num JSON com esquema), `piloto.ts` (a volta, no worker), `relatorios.ts` (colecção
  `relatorios`), `mensagem.ts` (o email). A chave `ANTHROPIC_API_KEY` só está no worker. `npm run teste:piloto` ensaia
  na conta de teste com uma IA fingida (correr depois de mexer no piloto ou na escrita).
- O registo dos pedidos da Google ao CSV (`conversionExportLog`) é do dashboard de leads: só se lê (`dbLeads()`).
- O retorno (fase 3, `lib/negocio/`): `atribuir.ts` (puro: lead → cliente → serviços), `negocio.ts` (de 6 em 6 h no
  worker: pede as leads ao dashboard de leads com `GADS_LEADS_TOKEN`, junta os `cliques` do click_view e lê na weby os
  contactos, os clientes e os serviços; guarda em `leads`, sem dados pessoais), `leitura.ts` (o ecrã Retorno). Os
  testes do retorno estão em `tests/unit/retorno.test.ts`: com o nome `negocio.test.ts` o vitest não carregava o
  ficheiro ("Cannot read properties of undefined (reading 'config')").
- Sessões próprias (`lib/auth/sessoes.ts`), com a password no formato do Meteor (`lib/auth/meteor.ts`). Em cada pedido
  confirma-se na weby que a pessoa continua administradora.
