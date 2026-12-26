# O piloto automático

A decisão do Helder (26/12/2026): há duas maneiras de mudar a conta, as duas ao mesmo tempo.

- **À mão**: os botões das páginas Campanhas, Palavras-chave, Termos e Anúncios (fases 2 e 4, `fase2-alteracoes.md`).
- **Pela IA**: o piloto lê os resultados todos os dias, decide o que mudar e escreve sempre um relatório com o que
  mudou e porquê.

Os dois passam pelo mesmo caminho da escrita: a pré-visualização na Google (`validateOnly`), os travões, o estado
relido antes de aplicar, e o registo em `escritas`. O piloto aparece no registo e no Histórico como "Piloto
automático".

## Como funciona uma volta

`lib/piloto/piloto.ts`, no worker, uma vez por dia à hora das Definições (por omissão 07:00 de Lisboa), ou um minuto
depois de alguém carregar em **Correr agora**:

1. **Os dados** (`dados.ts`), da nossa BD, sem gastar quota da Google nem ler a weby:
   - as campanhas (o orçamento, a licitação, o horário, as zonas, as métricas de 7 e 30 dias, o retorno de 90 dias);
   - as palavras-chave activas ou com gasto, os 120 termos de pesquisa que mais gastaram, os anúncios;
   - o dia da semana e a hora;
   - as leads e o custo dos últimos 14 dias;
   - os alertas das conversões, o gasto do mês e a projecção até ao fim do mês;
   - as alterações dos últimos 21 dias e os 5 relatórios anteriores.

   Na conta real são cerca de 21 mil tokens.
2. **A análise** (`ia.ts`): a Claude (`claude-opus-5-5`, pela API da Anthropic) responde num JSON com esquema fixo:
   o resumo, a análise, até 10 propostas (cada uma com o pedido, o porquê com os números, o que se espera e a
   prioridade) e o que vigiar. Se o modelo recusar, a Anthropic repete noutro modelo, no mesmo pedido.
3. **As regras** (`regras.ts`, puras, testes em `tests/unit/piloto.test.ts`). Cada proposta é recusada se:
   - não for uma alteração que a app sabe fazer, ou for uma das que o piloto não faz (remover campanhas e grupos,
     mostrar a quem só se interessa pelas zonas);
   - o que muda não existir na conta, ou repetir outra proposta do mesmo relatório;
   - levar o mês acima do **tecto mensal**, contando com as propostas anteriores do mesmo relatório;
   - subir o CPC ou o gasto com as **conversões a falhar** (alertas críticos abertos). Pausar e baixar continuam a
     poder-se.
4. **O modo** decide o resto:
   - **Sombra**: nada se aplica. O relatório diz o que teria feito.
   - **Aprovação**: cada proposta tem um botão "Pré-visualizar e aplicar" no ecrã Piloto (a janela normal das
     alterações) e um "Rejeitar".
   - **Sozinho**: aplica sem ninguém só isto:
     - pausar e activar palavras-chave;
     - negativas;
     - palavras-chave novas em frase ou exacta;
     - orçamentos e CPC que mudem no máximo a percentagem das Definições (20 %).

     Fica para aprovar:
     - tudo o resto (horários, zonas, campanhas, grupos, anúncios, remover, correspondência ampla);
     - os **anúncios novos**: a IA escreve 10 a 15 títulos e 4 descrições a partir dos actuais. Mantém os de desempenho
       BEST e GOOD e troca os LOW. Faz no máximo 2 por relatório, e só em grupos activos com anúncios fracos. No ecrã
       Piloto, "Rever e aplicar" abre a janela com os textos, para os editar antes de aplicar;
     - o que pedir a segunda confirmação da escrita;
     - o que passar o máximo de alterações por dia;
     - **tudo**, se as leads dos últimos 7 dias caírem para menos de 60 % das dos 7 antes. Nesse caso, a IA é
       mandada procurar a causa nas alterações recentes e propor desfazê-las.
5. **O relatório** fica na colecção `relatorios` (ecrã **Piloto**). Vai por email e push a quem recebe os alertas
   (Definições), salvo `AVISOS_ENVIO=desligado`. O email diz:
   - o que fez;
   - o que espera aprovação;
   - o que teria feito, em sombra;
   - o que os travões ou a Google recusaram.

   Cada linha leva o porquê.

## As Definições

Ficam na página Definições, no cartão "Piloto automático" (colecção `definicoes`, `_id: 'piloto'`):

- **O modo**: desligado, sombra, aprovação, sozinho. O **sozinho só abre 14 dias depois do primeiro relatório em
  sombra ou aprovação**: a ordem combinada no `plano-piloto.md`.
- **O objectivo**, um de dois:
  - a maior margem sem passar o tecto;
  - N clientes novos por mês a no máximo Y € cada.
- **O tecto do gasto por mês.**
- **A hora.**
- **Os limites do modo sozinho**: alterações por dia, maior mudança num dia.
- **As notas para a IA**: o que os números não dizem.

O botão **Parar** (ecrã Piloto) põe o modo em desligado na hora. Com o piloto desligado, **Correr agora** faz uma
volta em sombra: serve para ver o que faria, sem aplicar nada.

## O que custa

Cada volta é um pedido à API da Anthropic: cerca de 21 mil tokens de entrada e uns milhares de saída. Com o
`claude-opus-5-5` (4 USD por milhão de entrada, 20 USD de saída) dá uns 0,30 USD por dia. O custo de cada volta fica
no relatório. `PILOTO_MODELO` muda o modelo.

## Experimentar

- `npm run teste:piloto` (`scripts/ensaio-piloto.ts`, na conta de teste). Não gasta na IA: uma IA fingida devolve
  seis propostas conhecidas. O piloto corre em modo sozinho e o ensaio confirma:
  - três aplicadas: pausar uma palavra, uma negativa, o orçamento +10 %;
  - duas por aprovar: o horário e um anúncio novo;
  - duas recusadas: remover a campanha, e uma palavra que não existe;
  - o relatório guardado, e a BD local actualizada;
  - o registo em nome do piloto;
  - a aprovação de uma pessoa a marcar a proposta como aplicada, e que uma proposta já tratada não se volta a ligar.

  Depois desfaz. A 26/12/2026: 13 certas, 0 falhas.
- A IA a sério corre no servidor (a chave só está lá). A primeira volta foi a 26/12/2026, em sombra: 8 propostas, uns
  38 mil tokens de entrada, 0,36 USD.

## O que falta

- **O valor das conversões na Google** (fase 5) e **a previsão e a capacidade dos estafetas** (fase 6). Quando
  existirem, entram nos dados do piloto.
- **Voltar atrás sozinho.** Quando as leads caem, o piloto pára de aplicar e propõe desfazer. O desfazer espera por
  uma pessoa.
