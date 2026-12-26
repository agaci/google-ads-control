# Fase 5: o valor real de cada lead na Google

## O problema

Hoje a Google recebe uma conversão "Lead Yourbox" por cada lead: 1 € por uma lead completa, 0,50 € ou 0,30 € por um
quiz abandonado (o CSV do dashboard de leads, `GCLID_CONVERSOES.md`). Para ela, todas as leads valem o mesmo. Mas não
valem:

- "transportadoras" (ampla) deu 487 leads em 90 dias e só 7 clientes, com 126 € de margem;
- "empresa envio urgente" dá cerca de 10 % de clientes.

A licitação ("Maximizar conversões") procura mais leads, e não mais clientes. A fase 5 diz à Google quais leads deram
clientes e quanto deixaram.

## O que mudou na Google (verificado a 26/12/2026)

- **Desde 15/06/2026, as integrações novas de conversões offline têm de usar a Data Manager API.** A Google Ads API
  (`UploadClickConversions`) recusa projectos que não a usavam antes. O nosso nunca a usou.
- A Data Manager API (`datamanager.googleapis.com`, `events:ingest`):
  - usa a **mesma conta de serviço** (`google-ads-control@…`), com o acesso que ela já tem na conta Google Ads, e o
    âmbito `auth/datamanager`;
  - **não precisa de aprovação** nem de nível de acesso, e não gasta as 2 880 operações por dia da Google Ads API (tem
    quota própria, de 100 000 pedidos por dia);
  - tem **pré-visualização** (`validateOnly`), como a escrita da fase 2;
  - trabalha por lotes: aceita o pedido logo, processa depois, e diz o que aceitou e o que recusou numa consulta de
    estado, 30 minutos a 24 horas depois;
  - **actualiza o valor de uma conversão já enviada**: um segundo envio com o mesmo `transactionId` (o id da lead) e
    um valor novo é um ajuste. Não aumenta a contagem, só muda o valor. Não há retracções.
- Falta fazer: ligar a "Data Manager API" no projecto Google Cloud (`xenon-burner-518712-s1`). É um botão.

## A ideia

Os dados já estão cá desde a fase 3, na colecção `leads`: cada lead tem o gclid, o cliente, se já era cliente, os
serviços e a margem. A fase 5 manda esses números à Google, sempre pela pré-visualização primeiro, com registo de cada
envio (colecção `envios`) e a vigia a olhar para as recusas.

## O que o Helder decidiu (26/12/2026)

1. O caminho A: a acção nova "Cliente Yourbox", secundária para começar. O CSV continua com a "Lead Yourbox".
2. O valor: a margem dos serviços desde a lead, actualizada todos os dias até 90 dias depois do clique.
3. Os clientes que já o eram antes da lead não contam.
4. O consentimento: como no CSV, não se indica nada.

## As decisões (as opções que havia)

### 1. O caminho

**A. Uma acção nova "Cliente Yourbox", ao lado da actual (recomendado para começar)**
- O CSV continua a mandar a "Lead Yourbox" como hoje, sem mexer em nada do que funciona.
- A app manda uma conversão "Cliente Yourbox" por cada lead que deu cliente, com o valor da margem. O valor é
  actualizado enquanto o cliente fizer mais serviços, até 90 dias depois do clique.
- A acção nova começa como **secundária**: a licitação não a usa. Durante 2 a 4 semanas vê-se no Google Ads se os
  números batem com o ecrã Retorno.
- Depois decides se ela passa a principal. Aí a licitação procura clientes em vez de formulários. São uns 35 clientes
  por mês com clique: pouco, mas chega.
- São duas fontes, mas para acções diferentes: nada se conta duas vezes.

**B. A app passa a mandar tudo, numa só acção**
- A app manda a "Lead Yourbox" no dia da lead (com o id da lead como `transactionId`), e sobe o valor quando ela vira
  cliente.
- **A Programação do CSV desliga-se no mesmo dia** (uma só fonte, decisão de 2026).
- É o desenho mais limpo para um dia passar a "Maximizar o valor das conversões". Mas mexe no envio que hoje funciona
  ("Excelente"), e o envio passa a depender desta app.
- Pode fazer-se depois do A, sem perder nada.

### 2. O valor de um cliente

- **(recomendado)** A margem dos serviços desde a lead, actualizada uma vez por dia até 90 dias depois do clique, que
  é a janela da Google.
- Ou só a margem do primeiro serviço.
- Ou um valor fixo por cliente (ex.: 30 €).

### 3. Os clientes que já o eram antes da lead

Dos 102 clientes de 90 dias, 92 eram novos.

- **(recomendado)** Não contam: um cliente antigo que pesquisa a Yourbox e clica no anúncio não foi ganho pelo
  anúncio. Ensinar isso à Google leva-a a pagar por quem já viria.
- Ou contam com a margem, como os novos.
- Ou contam com uma parte da margem (ex.: metade).

### 4. O consentimento (RGPD)

A Google recomenda dizer, em cada conversão, se a pessoa consentiu o uso dos dados para publicidade (`adUserData`).
Sem isso, "pode não ser atribuída". O CSV de hoje não diz nada, e o site guarda o gclid sem esperar o consentimento,
por interesse legítimo (`GCLID_CONVERSOES.md`, "Decisões tomadas").

- **(recomendado, para não mudar nada)** Como o CSV: não dizer nada.
- Ou marcar consentido, se quem trata do RGPD confirmar que é assim.

### 5. A licitação

A app não muda a licitação (`CLAUDE.md`). Quando a "Cliente Yourbox" for principal e tiver umas semanas de dados,
mudar para "Maximizar o valor das conversões" é uma decisão tua, no Google Ads. A app mostra se há dados que cheguem.

## O que se faz (caminho A)

1. **O Helder**:
   1. liga a Data Manager API no Google Cloud;
   2. cria no Google Ads a acção "Cliente Yourbox": Importar de cliques, **secundária**, valores diferentes, contagem
      "uma", janela de 90 dias;
   3. diz-me o id dela (aparece no endereço da página da acção; não é segredo).
2. **Na app**:
   1. `lib/conversoes/`: o cliente para a Data Manager API (com o token da conta de serviço e o âmbito novo);
   2. a escolha do que enviar, pura e com testes (as regras 2 e 3);
   3. o envio no worker, uma vez por dia, depois do retorno: a pré-visualização primeiro e, se a Google aceitar, o
      envio;
   4. a consulta do estado no dia seguinte;
   5. o ecrã Conversões com o que foi enviado, aceite e recusado;
   6. a vigia a avisar das recusas e dos envios que falham.
3. **Experimentar**:
   1. a conta de teste não deixa experimentar conversões;
   2. faz-se na conta real com `validateOnly`, que não grava nada;
   3. o primeiro envio a sério é de poucos clientes, à mão (`npm run worker -- --uma --conversoes`), e só depois fica
      diário.
4. **Ao fim de 2 a 4 semanas**, comparar o Google Ads com o Retorno, e decidir a acção principal (e, mais tarde, o
   caminho B e a licitação por valor).

## Feito (26/12/2026)

- **Do lado da Google:**
  - a Data Manager API ficou ligada no projecto;
  - a acção **Cliente Yourbox** foi criada, com o id **7964209175**;
  - ela é **secundária** (`primaryForGoal: false`, confirmado pela API). O assistente da Google cria-a principal e
    junta o objectivo "Lead convertido" à licitação de todas as campanhas. Depois de criada, muda-se para secundária
    na lista de Todas as conversões.
- **Na app:**
  - `lib/conversoes/`;
  - no worker, depois de cada volta do retorno (de 6 em 6 horas), e de hora a hora a verificação do estado;
  - no ecrã Conversões, o cartão "Os clientes enviados à Google";
  - na vigia, dois avisos: quando o envio falha, e quando a Google recusa conversões.
- **Provado:** uma pré-visualização (`validateOnly`) na conta real, com uma conversão inventada, foi aceite. A conta de
  serviço entra, a acção existe e o formato está certo.
- **No servidor:**
  1. `CONVERSOES_CLIENTE_ACCAO=7964209175` no `.env` liga o modo de ensaio: só a pré-visualização, com os clientes
     verdadeiros;
  2. o primeiro envio a sério faz-se à mão, com poucos clientes:
     `docker exec -e CONVERSOES_ENVIO=ligado yb-gads-worker node .worker/worker.mjs --uma --conversoes --limite=5`;
  3. depois, `CONVERSOES_ENVIO=ligado` no `.env` deixa-o diário.
