# Fase 2: alterar a conta com segurança

Desde 24/12/2026, a app já sabe fazer alterações na conta Google Ads. Por agora, só numa **conta de teste** da Google.
Na conta real, os botões não aparecem e a app recusa as alterações, até se decidir ligar a escrita lá (no fim deste
documento).

## O que se pode alterar

| Onde | Alteração |
|------|-----------|
| Campanhas | Pausar ou activar uma campanha ou um grupo de anúncios; mudar o orçamento diário de uma campanha. |
| Palavras-chave | Pausar ou activar uma palavra-chave. |
| Termos de pesquisa | A partir de um termo: juntar uma palavra negativa, na campanha inteira ou só num grupo, ou juntar uma palavra-chave a um grupo. Em ambos os casos escolhe-se a correspondência (exacta, frase ou ampla). |
| Anúncios | Pausar ou activar um anúncio. |

Fica de fora, de propósito: a estratégia de licitação e os alvos (CPA, ROAS), porque não se mexe na licitação sem
conversões a entrar. Também ficam de fora criar campanhas e editar anúncios. Faz-se no site do Google Ads.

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
`localhost`, por isso entrar numa fecha a sessão da outra.

## Mais tarde: ligar a escrita na conta real

Só depois de experimentado na conta de teste, e com o OK do Helder:

1. No Google Ads real: Administrador → Acesso e segurança → a conta de serviço → mudar de "Só de leitura" para
   **Padrão**.
2. No servidor, em `~/google-ads-control/deploy/comgo/.env`: `PERMITIR_ESCRITA_REAL=sim`, e
   `docker compose up -d yb-gads`.
3. A página Campanhas passa a dizer "As alterações estão ligadas na conta REAL", e a janela de cada alteração diz o
   mesmo, a vermelho.

Para desligar, tira-se a linha e repete-se o `docker compose up -d yb-gads`. Mesmo com a escrita desligada na app, a
conta de serviço com "Só de leitura" já trava tudo do lado da Google.
