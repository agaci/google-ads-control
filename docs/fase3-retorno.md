# Fase 3: o retorno real

A Google só sabe que houve uma lead. A Yourbox sabe se essa lead virou cliente, quantos serviços fez e qual foi a
margem. Esta fase junta as duas coisas e mostra, **por campanha e por palavra-chave**, o custo, as leads, os clientes,
os serviços, a receita, a margem, o custo por cliente novo e a margem por cada euro gasto (ecrã **Retorno**).

Começou a 25/12/2026, logo depois da instalação no servidor.

## De onde vem cada coisa

```
Google (click_view)            dashboard de leads              weby (Yourbox)
gclid → campanha, grupo,       lead → gclid, hora              users → telefone, email
palavra-chave, anúncio         (as regras do CSV)              servicesHistory, services
        │                              │                               │
        └──────────── yb_gads.cliques ─┴── yb_gads.leads ──────────────┘
                                       (uma linha por lead, com tudo)
```

1. **Os cliques** (`lib/sync/cliques.ts`). O `click_view` dá, de cada gclid, a campanha, o grupo, a palavra-chave e o
   anúncio. A Google só o deixa ler um dia de cada vez e só dos últimos 90 dias. Por isso guarda-se na colecção `cliques`
   a cada sincronização: 2 dias na volta da hora, 7 na longa e 90 na primeira (90 operações, uma vez só). Não há termo de
   pesquisa por clique (a Google não o dá): o retorno fica por palavra-chave.
2. **As leads** (`lib/negocio/negocio.ts`). O worker pede-as ao dashboard de leads, de 6 em 6 horas, numa rota só de
   leitura (`GET /api/conversions/leads`, pela rede interna, com o segredo `GADS_LEADS_TOKEN`). Saem das mesmas regras
   do CSV que a Google recebe (`selectExportableLeads` e `selectEffectiveConversions`), só com gclid, juntas e sem
   cliques repetidos como no CSV. A rota não devolve dados pessoais, não marca nada e não escreve no
   `conversionExportLog` (esse registo é só dos pedidos da Google; um pedido nosso escondia uma falta dela).
3. **O cliente e os serviços** (`lib/negocio/atribuir.ts`, regra pura, com testes):
   - o contacto da lead (telefone ou email) lê-se no `messages` ou no `conversations` pelo id, e não se guarda;
   - o cliente é o utilizador da Yourbox com esse telefone (os últimos 9 algarismos) ou, sem ele, esse email; com dois
     utilizadores com o mesmo contacto, fica o mais antigo;
   - contam os serviços desse cliente feitos depois da lead, até 365 dias, executados ou cancelados com preço (os que a
     Yourbox fatura, como no histórico do cliente), do `servicesHistory` e do `services`;
   - com várias leads do mesmo cliente, cada serviço vai para a última lead antes dele (último toque): nunca conta duas
     vezes;
   - **novo**: o cliente ainda não tinha conta na Yourbox (criada no máximo um dia antes da lead). Um cliente antigo que
     volta pelo anúncio conta nos clientes, não nos novos;
   - a **margem** é `price - driverPrice`, só nos serviços com `driverPrice`. Os outros contam na receita e aparecem à
     parte.

A colecção `leads` guarda, de cada lead: a fonte e o id, o gclid, as horas, o valor do CSV, a campanha, o grupo, a
palavra-chave e o anúncio do clique, o id do cliente na weby, se já era cliente, e os serviços, a receita e a margem.
Não guarda telefones, emails nem nomes.

## O ecrã Retorno

- Os períodos são os das outras páginas (por omissão, os últimos 90 dias), e as leads contam no dia da lead.
- **Leads sem clique**: o gclid não está nos cliques (o clique tem mais de 90 dias, ou não veio da Pesquisa). Contam no
  total, não nas linhas.
- A vermelho, o custo das linhas que gastaram 50 € ou mais sem nenhum cliente.
- As leads recentes ainda não tiveram tempo de dar serviços: o retorno de um mês só se vê bem uns meses depois.

## Ligar no servidor

São três passos, os dois primeiros no dashboard de leads (por isso só depois de o Helder rever e aprovar a rota, no
ramo `feat/leads-para-google-ads` do dashboard de leads):

1. Gerar o segredo e pô-lo, com o mesmo valor, no `.env.local` do dashboard de leads (`GADS_LEADS_TOKEN`) e no `.env`
   desta app (`deploy/comgo/.env`, `GADS_LEADS_TOKEN`).
2. Actualizar o dashboard de leads (o `yourbox-leads`) como de costume.
3. Actualizar esta app: `git pull` e `docker compose up -d --build`. Na primeira volta, o worker lê os 90 dias de
   cliques (90 operações) e, a seguir, o retorno: `retorno ok: … leads do dashboard, … com clique, … clientes`.

O passo a passo para o Helder está em `deploy/comgo/LEIA-ME.md` ("Ligar o retorno").

## Experimentado

A 25/12/2026, no PC: a sincronização dos cliques na conta real (6 993 cliques em 90 dias, 102 operações na volta) e o
retorno com uma rota de ensaio no lugar do dashboard de leads, a BD local da weby e uma BD de ensaio para as leads
(apagadas no fim). Uma lead ligada ao clique e a um cliente antigo deu 35 serviços (34 do histórico e 1 activo,
conferidos à mão na BD), a receita e a margem; uma lead sem cliente e uma sem clique ficaram como deviam. O ecrã abriu
com os números certos.

Falta ver com os dados de produção, depois de ligado.

## Depois

- Enviar as conversões pela API (`UploadClickConversions`) em vez do CSV, e desligar a Programação no mesmo dia.
- Com o retorno a correr uns meses, mandar à Google o valor real (ajustes de conversão) e pensar em "Maximizar o valor
  das conversões". Nunca mexer na licitação sem conversões a entrar.
