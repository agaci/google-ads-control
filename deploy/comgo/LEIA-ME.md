# A app Google Ads no servidor do comgo

São dois contentores, ao lado dos da Yourbox, no Ubuntu (WSL) do servidor:

- `yb-gads`: a app, publicada em `https://ads.yourbox.pt` pelo túnel `comgo` da Cloudflare;
- `yb-gads-worker`: a sincronização com a Google, a vigia das conversões e o envio dos alertas.

Usam o Mongo da Yourbox (`yb-mongo-teste`). Lêem da `weby` e escrevem só na `yb_gads`.

A app funciona sozinha, com o login directo (o email e a password da Yourbox). O link no menu do backoffice é um
passo à parte, no fim: precisa das alterações da yourbox-next, que estão no ramo `feat/link-google-ads`.

## Primeira instalação

1. Entrar no Ubuntu do servidor e clonar o repositório, da mesma maneira que a yourbox-next foi clonada (o repositório
   é privado):

   ```
   cd ~ && git clone https://github.com/agaci/google-ads-control.git && cd google-ads-control/deploy/comgo
   ```

2. Criar o `.env`, que fica fora do git:

   ```
   cp .env.example .env && nano .env
   ```

   e preencher:
   - `REDE_TUNEL`: o mesmo valor do `.env` da Yourbox (`grep REDE_TUNEL ~/yourbox-next/deploy/comgo/.env`);
   - `MAIL_URL`: o mesmo valor do `.env` da Yourbox (`grep ^MAIL_URL ~/yourbox-next/deploy/comgo/.env`), para os
     emails dos alertas. Sem ele, os emails ficam só no registo e o push funciona na mesma;
   - `ENTRADA_SEGREDO`: pode ficar vazio por agora. Só serve para o link do backoffice (ver "O link no menu", em baixo).

3. Confirmar em que rede está o Mongo da Yourbox:

   ```
   docker inspect yb-mongo-teste --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}'
   ```

   Deve mostrar `yb-teste_interna`. Se mostrar outro nome, pô-lo em `REDE_YOURBOX` no `.env`. (O
   `docker network ls | grep interna` pode não a mostrar: o que conta é esta resposta.)

4. Pôr a chave da conta de serviço da Google. Está no PC de desenvolvimento, em
   `C:\segredos\google-ads\conta-servico.json`, que não é o servidor: passa-se por copiar e colar, nunca por email ou
   chat.
   1. No PC, abrir o ficheiro com o Bloco de Notas, Ctrl+A e Ctrl+C.
   2. No servidor: `mkdir -p segredos && nano segredos/gads-conta-servico.json`, colar (Ctrl+Shift+V), gravar (Ctrl+O,
      Enter) e sair (Ctrl+X).
   3. `chmod 644 segredos/gads-conta-servico.json`, para o contentor (que corre com o utilizador `node`) o conseguir
      ler.
   4. Confirmar, sem mostrar a chave:

      ```
      python3 -c "import json;d=json.load(open('segredos/gads-conta-servico.json'));print('ok', d.get('type'), 'private_key' in d)"
      ```

      Deve mostrar `ok service_account True`. Se der erro, a colagem ficou incompleta: abrir de novo com o `nano`,
      apagar tudo e colar outra vez.

5. Compilar e arrancar: `docker compose up -d --build`. A primeira compilação demora uns minutos.

6. Ver se arrancaram bem:
   - `docker compose ps`: os dois contentores em "Up", e o `yb-gads` a ficar "healthy" ao fim de uns segundos;
   - `docker logs --tail 30 yb-gads-worker`: ao fim de um minuto deve aparecer
     `sincronização inicial ok, 102 operações` (90 delas são os cliques, um dia de cada vez) e a seguir `vigia: …`. A primeira volta traz 400 dias;
   - `docker logs --tail 30 yb-gads`: sem erros.

7. Publicar o endereço na Cloudflare: túnel `comgo` → Routes → Add route → Published application, com
   `ads.yourbox.pt` → `http://yb-gads:3400`.

   Sem Cloudflare Access por agora: o Zero Trust não está activado nesta conta da Cloudflare (25/12/2026). A app só
   deixa entrar os administradores da Yourbox e confirma-o na weby em cada pedido. Se um dia se activar o Zero Trust,
   juntar-lhe uma aplicação "Self-hosted" para `ads.yourbox.pt`, só com os emails dos administradores.

8. Abrir `https://ads.yourbox.pt/ligacao`, entrar com o email e a password da Yourbox, e confirmar:
   - os quatro passos da ligação a verde;
   - a Sincronização com a primeira volta;
   - em "Alterações (fase 2)": "Alterações desligadas: esta é a conta real". É o esperado.

9. Abrir Conversões. No quadro "O ficheiro do dashboard de leads" devem aparecer os pedidos da Google ao CSV, às 03:27
   de cada dia, com resposta 200. Se aparecer "Sem registos para ler", o dashboard de leads guarda o registo noutra BD:
   1. Ver qual: `docker exec yourbox-leads printenv MONGODB_DB`. Se não mostrar nada, é a `weby`.
   2. Se não for `weby`, pôr esse nome em `MONGO_BD_LEADS` no `.env` e fazer `docker compose up -d`.
   3. Se continuar "Sem registos para ler", o dashboard de leads usa outro Mongo. Diz-me, e a regra do CSV fica parada
      até se resolver; as outras continuam.

10. Em Definições:
    1. Escolher quem recebe os alertas por email.
    2. Carregar em "Receber os alertas neste browser", para o push.
    3. Gravar.
    4. Carregar em "Enviar um aviso de teste" e confirmar que chega o email e a notificação. No Windows, a notificação
       pode ir direita ao centro de notificações (Windows + N) sem aparecer no ecrã.

11. No PC, não deixar a correr o `npm run worker`: gasta a mesma quota da Google que o servidor.

Instalado assim a 25/12/2026, com tudo confirmado: a ligação, a sincronização, os pedidos ao CSV, o email e o push.

## O link no menu do backoffice

Depois de revistas e aprovadas as alterações da yourbox-next (ramo `feat/link-google-ads`, `docs/entrada-yourbox.md`):

1. Gerar um segredo: `openssl rand -base64 36`.
2. Pô-lo em dois sítios, com o mesmo valor:
   - em `ENTRADA_SEGREDO`, no `.env` desta app;
   - em `ENTRADA_SEGREDO_GADS`, no `.env` da Yourbox (`~/yourbox-next/deploy/comgo/.env`).
3. Aqui: `docker compose up -d yb-gads`.
4. Na Yourbox, actualizar a app nova (o `yb-next-teste`) como de costume. O item "Google Ads" aparece em Administração,
   só para os administradores.

## Ligar o retorno (fase 3)

Depois de revista e aprovada a rota do dashboard de leads (ramo `feat/leads-para-google-ads`, `docs/fase3-retorno.md`):

1. Gerar o segredo e escrevê-lo nos dois `.env` sem aparecer no ecrã (o do dashboard de leads é o `.env.local`, na
   pasta dele):

   ```
   S=$(openssl rand -base64 36) && printf '\nGADS_LEADS_TOKEN=%s\n' "$S" >> ~/dashboard-leads-control/.env.local && sed -i "s|^GADS_LEADS_TOKEN=$|GADS_LEADS_TOKEN=$S|" ~/google-ads-control/deploy/comgo/.env && grep -q "^GADS_LEADS_TOKEN=." ~/google-ads-control/deploy/comgo/.env || printf '\nGADS_LEADS_TOKEN=%s\n' "$S" >> ~/google-ads-control/deploy/comgo/.env; unset S
   ```

2. Actualizar o dashboard de leads como de costume (o `DEPLOY.md` dele).
3. Aqui: `cd ~/google-ads-control && git pull && cd deploy/comgo && docker compose up -d --build`.
4. Ao fim de uns minutos, `docker logs --tail 30 yb-gads-worker` deve mostrar `retorno ok: … leads do dashboard, … com
   clique, … clientes com serviços`. Se mostrar `recusou o segredo`, os dois valores não são iguais.
5. Abrir `https://ads.yourbox.pt/retorno`.

## Ligar o piloto automático

O piloto (`docs/piloto.md`) precisa de uma chave da API da Anthropic, só no worker.

1. Criar a chave em https://platform.claude.com → **API keys** → **Create key**. Não a mandar pelo chat nem por email.
2. No servidor, guardá-la no `.env` sem aparecer no ecrã. Cola-se a chave quando o comando a pedir; não aparece nada
   enquanto se cola:

   ```
   cd ~/google-ads-control/deploy/comgo && read -rsp 'Cole a chave e carregue Enter: ' K && echo && grep -v '^ANTHROPIC_API_KEY=' .env > .env.novo && printf 'ANTHROPIC_API_KEY=%s\n' "$K" >> .env.novo && mv .env.novo .env && chmod 600 .env; unset K
   ```

3. Actualizar: `cd ~/google-ads-control && git pull && cd deploy/comgo && docker compose up -d --build`.
4. `docker logs --tail 5 yb-gads-worker` deve dizer `piloto com IA` na linha "a arrancar".
5. A primeira volta, em sombra (não aplica nada, mesmo com a escrita ligada):
   `docker exec yb-gads-worker node .worker/worker.mjs --uma --piloto`. Leva um ou dois minutos e mostra as propostas.
6. Abrir `https://ads.yourbox.pt/piloto` para ler o relatório, e escolher o modo em Definições → Piloto automático
   (começar pela sombra).

## Actualizar

`cd ~/google-ads-control && git pull && cd deploy/comgo && docker compose up -d --build`

## Se algo correr mal

- `docker logs --tail 100 yb-gads`: os erros da app.
- `docker logs --tail 100 yb-gads-worker`: cada sincronização, as operações gastas, cada alerta que abre ou fecha e
  cada envio.
- `docker exec yb-gads-worker node .worker/worker.mjs --uma --longa`: uma volta já, relendo os últimos 30 dias. Se o
  worker estiver a meio de outra volta, diz "sincronização já a correr noutro lado" e não lê nada.
- A página `/ligacao` diz em que passo falha a ligação à Google, e o que fazer.
- `/api/saude` responde `{"ok":true}` se a app e a BD estiverem bem.
- Para parar tudo: `docker compose down`. A BD `yb_gads` fica, e a Yourbox não é afectada.
