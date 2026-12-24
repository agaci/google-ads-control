# Fase 0: o acesso à Google Ads API

O que o Helder faz uma vez, na Google, para a app ler a conta `244-927-7323 Yourbox Lda`. Verificado nas páginas da
Google a 24/12/2026: desde 09/09/2026 não há developer token nem é preciso conta de gestor (MCC); o acesso é do projecto
Google Cloud, e a app entra com uma conta de serviço.

Tempo estimado: 20 a 30 minutos.

## Passos

1. Abrir https://console.cloud.google.com com a conta Google que é administradora da conta Google Ads.
2. **Criar o projecto**: no topo, o selector de projectos → "Novo projecto". Nome: `yourbox-google-ads`. Criar e
   confirmar que fica seleccionado no topo.
3. **Activar a Google Ads API**: abrir https://console.cloud.google.com/flows/enableapi?apiid=googleads.googleapis.com
   (com o projecto novo seleccionado) e carregar em "Activar". Isto dá acesso de teste.
4. **Pedir o nível Explorer**: abrir https://console.cloud.google.com/google/ads-apis/overview, preencher o pedido e
   enviar. Segundo a Google, a revisão é automática e, na maior parte dos casos, sobe logo para Explorer (2 880
   operações por dia na conta real, que chegam para as fases 1 e 2).
5. **Criar a conta de serviço**: menu ☰ → "IAM e administração" → "Contas de serviço" → "Criar conta de serviço".
   - Nome: `google-ads-control`. Não é preciso dar-lhe funções (roles) no projecto: carregar em "Concluído".
   - Abrir a conta criada → separador "Chaves" → "Adicionar chave" → "Criar nova chave" → JSON → "Criar". O browser
     descarrega um ficheiro `.json`. **Esse ficheiro é a chave: não o mandar por email nem pelo chat.**
   - Copiar o email da conta de serviço (termina em `@yourbox-google-ads.iam.gserviceaccount.com`).
6. **Dar-lhe acesso à conta Google Ads**: em https://ads.google.com, na conta 244-927-7323 → "Administrador" → "Acesso e
   segurança" → separador "Utilizadores" → botão "+".
   - Email: o da conta de serviço (passo 5).
   - Nível de acesso: **"Só de leitura"** para já. Na fase 2 (alterações a partir da app) sobe-se para "Padrão". Assim,
     até lá, nenhum erro da app consegue mudar a conta.
   - Se a Google pedir a aprovação de outro administrador (aprovação de várias partes), aprová-la.
7. **Guardar a chave**:
   - Neste PC: criar a pasta `C:\segredos\google-ads\` (fora das pastas dos projectos) e mover para lá o ficheiro do
     passo 5, com o nome `conta-servico.json`. No `.env.local` da app, juntar:
     ```
     GADS_CONTA_SERVICO=C:/segredos/google-ads/conta-servico.json
     GADS_CLIENTE_ID=244-927-7323
     ```
   - No servidor, só quando se instalar lá (ver `deploy/comgo/LEIA-ME.md`, passo 4).
8. **Verificar**: com a app a correr (`npm run dev`), abrir http://localhost:3400/ligacao. Os quatro passos devem ficar a
   verde, e a Visão geral passa a mostrar as campanhas.

Se um passo ficar a vermelho, a própria página diz o que falta. Os casos mais comuns: a API não está activada (passo 3),
o pedido do Explorer ainda não foi aprovado (passo 4), ou falta o utilizador na conta Google Ads (passo 6).

## Para mais tarde (não é preciso agora)

- **Nível Basic** (15 000 operações por dia, Planeador de Palavras-chave e dados da faturação): primeiro a verificação
  da marca do projecto Google Cloud, depois o pedido na mesma página do passo 4 (a Google diz que revê em minutos).
- **Conta de teste para a fase 2**: as alterações feitas a partir da app em desenvolvimento devem ir a uma conta de
  teste da Google, nunca à conta real. Prepara-se quando se começar a fase 2.
- **Rodar a chave**: se o ficheiro da chave alguma vez sair de onde deve, apagá-la na consola (passo 5, separador
  "Chaves") e criar outra.
