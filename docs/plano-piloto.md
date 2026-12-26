# Plano: das alterações à mão ao piloto automático (fases 4 a 7)

O objectivo, nas palavras do Helder (26/12/2026): mais leads e com qualidade, o investimento rentabilizado, a previsão
das leads, dos serviços, dos kms e dos estafetas em função do que se gasta, e um piloto automático que opere sozinho
em função dos resultados e dos objectivos.

## Decisões do Helder (26/12/2026)

1. **A ordem** é 4 → 5 → 6 → 7. Cada fase só começa quando a anterior provou que funciona.
2. **O objectivo do piloto escolhe-se nas Definições**, entre dois:
   - a maior margem possível, sem passar o tecto mensal;
   - N clientes novos por mês, a no máximo Y € cada.

   O tecto mensal edita-se nas Definições.
3. **A capacidade dos estafetas edita-se nas Definições**, porque muda: um estafeta pode fazer 3 serviços de 100 km ou
   10 de 20 km. O Helder actualiza-a com os números da plataforma, por mês ou por ano.

## Fase 4: as alterações à mão

Feito a 26/12/2026, experimentado na conta de teste (`npm run teste:ensaio`): as palavras-chave (juntar, CPC,
correspondência, remover), as campanhas (horário, zonas, a quem mostra, remover campanhas e grupos) e os anúncios novos
(à mão, a partir de um que já existe, e propostos pelo piloto, sempre para aprovar). A fase 4 está completa.

Tudo com pré-visualização (`validateOnly`), confirmação com o antes e o depois, e registo, como na fase 2.

**Mudança de ordem, decidida pelo Helder a 26/12/2026:** as duas maneiras ao mesmo tempo, a manual e a automática pela
IA, que lê os resultados e faz sempre um relatório do que mudou e porquê. O piloto (fase 7) foi feito já, com os três
modos e os limites (`piloto.md`). Usa o retorno da fase 3 em vez do valor das conversões e da previsão, que vêm depois
(fases 5 e 6).

- Campanhas: activar, pausar, remover; orçamento; horários; zonas.
- Palavras-chave: criar, mudar o CPC máximo, mudar a correspondência (a Google não a deixa mudar: cria-se a nova e
  pausa-se a antiga), pausar, remover; negativas na campanha, no grupo e em listas.
- Anúncios: pausar, activar; anúncios novos com textos propostos pela IA, aplicados só com aprovação.

Antes de mais nada: a conta de teste da Google (passos em `fase2-alteracoes.md`). Só depois de experimentado lá se
liga a escrita na conta real.

## Fase 5: o valor certo na Google

As conversões passam a ir pela API (`UploadClickConversions`), com o valor real de cada lead: cliente ou não, novo ou
antigo, a margem. A Programação do CSV desliga-se no mesmo dia (uma só fonte). Com isto, a licitação da Google procura
leads que dão clientes com margem, e não só formulários. É a maior alavanca para "leads com qualidade".

## Fase 6: a previsão

"Gastando X por mês: tantas leads, clientes, serviços, kms e estafetas", sempre com um intervalo e nunca com um número
só. Usa:

- o nosso histórico: custo por dia → leads → clientes → serviços (fase 3);
- os simuladores da Google (`campaign_simulation`: orçamento e CPA alvo), que se lêem com o nosso nível de acesso;
- da weby, os kms de cada serviço (`totalDistance`), o estafeta (`driver.userId`), o tipo de viatura
  (`driver.driver.typeOfVehicle`) e o tipo de serviço (`parameters.type`).

**Os estafetas precisos** contam-se por dois limites, os dois nas Definições: serviços por dia e kms por dia de cada
estafeta. É preciso o maior dos dois: `max(serviços ÷ serviços por estafeta, kms ÷ kms por estafeta)`. A app pode
sugerir os valores a partir do histórico da weby (a mediana por estafeta e por dia de trabalho), mas é o número das
Definições que conta.

A curva só fica fiável com uns meses de dados: a captura do gclid só existe desde 07/08/2026.

## Fase 7: o piloto automático

Lê os objectivos e a capacidade nas Definições e decide todos os dias: dinheiro por campanha, palavras que gastam sem
dar clientes, negativas, alvos de CPA ou ROAS em passos pequenos. Três modos, por esta ordem:

1. **Sombra.** Decide mas não aplica, durante 2 a 4 semanas. Compara-se com o que aconteceu.
2. **Aprovação.** Propõe; aplica com um clique.
3. **Sozinho, dentro de limites.**
   - Um tecto de gasto que nunca passa.
   - Um máximo de mudança por dia.
   - Volta atrás sozinho se as leads caírem.
   - Um botão de parar.
   - Um email por dia com o que fez.

Os textos de anúncios e as campanhas novas pedem sempre aprovação.

Quando se ligar o modo sozinho, muda a regra "nada escreve sozinho" do `CLAUDE.md`. A decisão já é do Helder (26/12/2026);
os limites e o modo escolhem-se nas Definições.
