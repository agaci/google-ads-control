# Fase 2: alterar a conta com segurança

Desde 24/12/2026, a app já sabe fazer alterações na conta Google Ads. Por agora, só numa **conta de teste** da Google
(criada e experimentada a 26/12/2026: ver "A conta de teste, feita").
Na conta real, os botões não aparecem e a app recusa as alterações, até se decidir ligar a escrita lá (no fim deste
documento).

## O que se pode alterar

| Onde | Alteração |
|------|-----------|
| Campanhas | Pausar ou activar uma campanha ou um grupo de anúncios; mudar o orçamento diário de uma campanha. Fase 4: o horário, as zonas (as que mostram e as excluídas), a quem mostra (quem está nas zonas, ou também quem se interessa por elas), remover uma campanha ou um grupo. |
| Palavras-chave | Pausar ou activar; juntar uma palavra-chave a qualquer grupo; mudar o CPC máximo (só nas campanhas com licitação manual; vazio volta ao do grupo); mudar a correspondência; remover (fase 4, 26/12/2026). As que não têm métricas no período aparecem numa lista à parte, com os mesmos botões. |
| Termos de pesquisa | A partir de um termo: juntar uma palavra negativa, na campanha inteira ou só num grupo, ou juntar uma palavra-chave a um grupo. Em ambos os casos escolhe-se a correspondência (exacta, frase ou ampla). |
| Anúncios | Pausar ou activar um anúncio. |

Fica de fora, de propósito: a estratégia de licitação e os alvos (CPA, ROAS), porque não se mexe na licitação sem
conversões a entrar. Também ficam de fora criar campanhas e editar anúncios. Faz-se no site do Google Ads.

**As campanhas (fase 4):**

- **O horário** é um intervalo de horas certas por dia (no fuso da conta, Lisboa), ou "sempre". A app só tira e junta
  os intervalos que mudam. Sem nenhum dia, recusa: para isso pausa-se a campanha. Os intervalos com minutos quebrados
  (ex.: 08:15), que a app não sabe manter, são substituídos, e a janela avisa.
- **As zonas** escolhem-se pelo nome da lista da Google (em inglês e sem acentos: Lisbon, Braganca District), que a
  sincronização lê uma vez por mês para a colecção `geo` (`GET /api/geo`). A app faz a diferença com as de agora. Sem
  nenhuma zona a campanha mostrava-se no mundo inteiro: a app recusa.
- **A quem mostra:** "quem está nas zonas" ou "também quem se interessa por elas". Neste caso a janela avisa que, num
  serviço local, costuma ser dinheiro perdido. As campanhas da Yourbox estão em "quem está nas zonas".
- **Remover** uma campanha ou um grupo pede sempre a segunda confirmação.
- O ecrã Campanhas mostra o horário e as zonas de cada uma, da colecção `criteriosCampanha` (sincronizada de hora a
  hora, 1 operação).

**As palavras-chave (fase 4):**

- **CPC máximo.** Com licitação automática (maximizar conversões, CPA alvo…), a Google ignora o CPC de cada
  palavra: a app recusa e diz porquê. Acima do travão "CPC máximo de uma palavra-chave" (10 € por omissão, nas
  Definições), recusa. Uma subida acima da percentagem do orçamento pede a segunda confirmação.
- **Correspondência.** A Google não deixa mudar a de uma palavra que existe: a app cria a nova (com o mesmo estado e o
  mesmo CPC) e põe a de agora em pausa, com o histórico dela, num só pedido. Se a nova já existir no grupo, recusa.
- **Remover** não se desfaz (cria-se de novo, sem histórico): pede sempre a segunda confirmação, e a janela lembra que
  pausar chega para parar de gastar.

## Como é cada alteração

1. **Pré-visualizar.** A app lê da Google o estado de agora e mostra o antes e o depois. Depois pede à Google que
   valide a alteração sem a aplicar (`validateOnly`). Se a Google recusar, aparece o motivo e nada muda.
2. **Confirmar.** A pré-visualização vale 10 minutos, e só a pode confirmar quem a pediu. Antes de aplicar, a app volta
   a ler o estado. Se alguém tiver mudado a mesma coisa entretanto, a app pára e pede uma nova pré-visualização.
3. **Registo.** Tudo fica na colecção `escritas` e no Histórico de alterações, em "Feitas por esta app": quem, quando,
   o quê, o antes, o depois e a resposta da Google. Também fica o que a Google recusou.

Cada passo gasta 2 operações da quota: uma leitura e um envio.

## Os travões

- **A guarda da conta** (`lib/escrita/guarda.ts`). Antes de qualquer alteração, mesmo só a pré-visualização, a app
  confirma na Google que a conta é de teste (`customer.test_account`). Na conta real, só escreve com
  `PERMITIR_ESCRITA_REAL=sim` no ambiente do servidor.
- **O orçamento máximo** por dia, de 150 € por omissão. Acima disso, a app recusa.
- **Uma subida grande de orçamento**, acima de 50 %, pede uma segunda confirmação. Os dois limites mudam-se em
  Definições.
- **Avisos** que aparecem na janela da alteração:
  - ao activar uma campanha ou subir um orçamento com alertas críticos das conversões abertos;
  - quando um orçamento é partilhado com outras campanhas;
  - numa negativa ampla, ou numa negativa que tape palavras-chave que já existem.
- **Pedidos repetidos ou que não fazem sentido** não chegam à Google: pôr "em pausa" o que já está em pausa, uma
  negativa que já existe, um identificador inválido.

## Passos para o Helder: a conta de teste

A Google só deixa experimentar alterações em contas de teste. Uma conta de teste não mostra anúncios nem gasta
dinheiro.

1. Escolher a conta Google para os testes. Tem de ser uma que não seja utilizadora de nenhuma conta de gestor (MCC)
   real. Na dúvida, criar um Gmail novo só para isto.
2. Com essa conta, abrir https://ads.google.com/intl/pt-PT_pt/home/tools/manager-accounts/ e criar uma **conta de
   gestor de teste**: na página de criação há a opção de conta de teste. Confirmar que aparece a etiqueta vermelha
   "Conta de teste" no topo.
3. Dentro dessa conta de gestor: Contas → Criar nova conta → Criar uma conta de cliente nova. Nome "Yourbox teste",
   moeda EUR, fuso Lisboa. Fica automaticamente de teste.
4. Na conta de cliente de teste, criar uma campanha de Pesquisa com dois grupos de anúncios e algumas palavras-chave.
   Não precisa de pagamento: numa conta de teste nada é publicado.
5. Na conta de cliente de teste: Administrador → Acesso e segurança → "+" → o email da conta de serviço
   (`google-ads-control@xenon-burner-518712-s1.iam.gserviceaccount.com`), com acesso **Padrão** (Standard). É preciso
   Padrão para alterar. Na conta real ela continua com "Só de leitura".
6. No PC, criar o ficheiro `C:\projetos\Google-Ads\.env.teste.local` (fica fora do git) com uma linha, os 10
   algarismos da conta de cliente de teste:

   ```
   GADS_CLIENTE_ID=123-456-7890
   ```

7. Dizer-me que está feito. Eu corro `npm run teste:worker`, que sincroniza a conta de teste para a BD
   `yb_gads_teste`, e `npm run teste:dev`, que abre a app em http://localhost:3401. Em Ligação à Google, o passo
   "Leitura da conta" deve dizer "conta de teste". Depois experimenta-se cada alteração.

A app da conta real continua em http://localhost:3400, com a sua BD. As duas partilham o cookie de sessão de
`localhost`, por isso entrar numa fecha a sessão da outra. E não correm ao mesmo tempo: o Next 16 recusa um segundo
`next dev` na mesma pasta ("Another next dev server is already running"). Pára-se uma para abrir a outra. O
`npm run teste:ensaio` não precisa de nenhuma das duas.

## A conta de teste, feita (26/12/2026)

- Com um Gmail só para os testes (o Helder sabe qual): a conta de gestor de teste **Yourbox Testes MCC (516-712-1609)**,
  dentro dela uma segunda de gestor criada sem querer (596-729-7719, vazia), e a conta de cliente de teste
  **Yourbox teste (505-885-2141)**, com a conta de serviço em acesso Padrão. Nas contas de teste, o Google Ads mostra
  "(Fechado)" e uma bolinha vermelha, e a faturação dá "não suportada": é normal.
- O acesso tem de ser dado na conta de cliente: a app ainda não entra por uma conta de gestor (`login-customer-id`).
- `.env.teste.local`: `GADS_CLIENTE_ID=505-885-2141`.
- `npm run teste:preparar` (`scripts/preparar-teste.ts`) criou pela API, depois de a guarda confirmar
  `customer.test_account`: «Teste - URGENTE» (20 €/dia, activa, negativa "emprego", grupos "Envio urgente" e
  "Transportadora") e «Teste - EMPRESAS» (8 €/dia, em pausa, grupos "Empresas de transporte" e "Preços"), com 10
  palavras-chave das três correspondências e um anúncio por grupo. Se as campanhas já existirem, não cria nada.
- `npm run teste:ensaio` (`scripts/ensaio-escrita.ts`) passa cada alteração pelo caminho completo da app (guarda,
  pré-visualização, registo, aplicar com o estado relido, BD local) e desfaz o que se pode desfazer. A 26/12: 15 ok,
  0 falhas. Activar e pausar campanha, grupo, palavra e anúncio; orçamento; negativa; palavra nova; e o conflito (uma
  pré-visualização é recusada se a conta mudar entretanto). Gasta cerca de 60 operações. Com a fase 4 (26/12): 21 ok,
  0 falhas, com uma palavra nova (com um carimbo, para se poder repetir), o CPC, a correspondência, remover as duas, e
  a prova de que as removidas saem da BD local. Cerca de 100 operações. Com as campanhas: 30 ok, 0 falhas (horário,
  zonas, a quem mostra, e remover um grupo e uma campanha que o ensaio cria só para isso). Cerca de 140 operações.
- A Google não deixa experimentar numa conta de teste as simulações de lances nem o envio de conversões: essas partes
  (fases 5 e 6) provam-se de outra maneira.

## Os anúncios novos (fase 4, 26/12/2026)

- Na página Anúncios, cada anúncio adaptável tem o botão **Novo anúncio a partir deste**. Abre a janela com os títulos,
  as descrições, o endereço e os caminhos dele, para editar. A Google não deixa mudar os textos de um anúncio que já
  existe: cria-se um novo e, depois de aprovado, pausa-se o antigo.
- Os limites da Google, validados antes de chegar lá:
  - 3 a 15 títulos de até 30 caracteres, sem pontos de exclamação;
  - 2 a 4 descrições de até 90 caracteres;
  - nada repetido e sem emojis;
  - caminhos até 15 caracteres, sem espaços.
- Os travões:
  - no máximo 3 anúncios adaptáveis activos por grupo (o máximo da Google);
  - nada de um anúncio com os mesmos títulos de outro;
  - aviso se o domínio não for o dos outros anúncios do grupo, e com menos de 8 títulos.
- O anúncio fica activo e a Google revê-o antes de o mostrar.
- O piloto também os propõe, sempre para aprovar (`piloto.md`).
- Ensaio na conta de teste: com o anúncio novo, criado, guardado na BD local e pausado, 33 ok e 0 falhas.

## Ligar a escrita na conta real (ligada a 26/12/2026)

Só depois de experimentado na conta de teste, e com o OK do Helder:

1. No Google Ads real: Administrador → Acesso e segurança → a conta de serviço → mudar de "Só de leitura" para
   **Padrão**.
2. No servidor, em `~/google-ads-control/deploy/comgo/.env`: `PERMITIR_ESCRITA_REAL=sim`, e
   `docker compose up -d` (a app e o worker: o piloto no modo sozinho escreve pelo worker). Feito a 26/12/2026.
3. A página Campanhas passa a dizer "As alterações estão ligadas na conta REAL", e a janela de cada alteração diz o
   mesmo, a vermelho.

Para desligar, tira-se a linha e repete-se o `docker compose up -d yb-gads`. Mesmo com a escrita desligada na app, a
conta de serviço com "Só de leitura" já trava tudo do lado da Google.
