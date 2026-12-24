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

3. Confirmar o nome da rede da Yourbox: `docker network ls | grep interna` deve mostrar `yb-teste_interna`. Se mostrar
   outro nome, pô-lo em `REDE_YOURBOX` no `.env`.

4. Pôr a chave da conta de serviço da Google:
   1. `mkdir -p segredos`
   2. Copiar para `~/google-ads-control/deploy/comgo/segredos/` o ficheiro do PC
      `C:\segredos\google-ads\conta-servico.json`, com o nome `gads-conta-servico.json`. Copia-se como se copiam os
      outros segredos do servidor, nunca por email ou chat. A partir do Ubuntu, o disco do Windows está em `/mnt/c/`.
   3. `chmod 644 segredos/gads-conta-servico.json`, para o contentor (que corre com o utilizador `node`) o conseguir
      ler.

5. Compilar e arrancar: `docker compose up -d --build`. A primeira compilação demora uns minutos.

6. Ver se arrancaram bem:
   - `docker compose ps`: os dois contentores em "Up", e o `yb-gads` a ficar "healthy" ao fim de uns segundos;
   - `docker logs --tail 30 yb-gads-worker`: ao fim de um minuto deve aparecer
     `sincronização inicial ok, 12 operações` e a seguir `vigia: …`. A primeira volta traz 400 dias;
   - `docker logs --tail 30 yb-gads`: sem erros.

7. Publicar o endereço na Cloudflare: túnel `comgo` → Routes → Add route → Published application, com
   `ads.yourbox.pt` → `http://yb-gads:3400`. Recomendo protegê-lo também com o Cloudflare Access, só com os emails dos
   administradores, como o `espelho.yourbox.pt`.

8. Abrir `https://ads.yourbox.pt/ligacao`, entrar com o email e a password da Yourbox, e confirmar:
   - os quatro passos da ligação a verde;
   - a Sincronização com a primeira volta;
   - em "Alterações (fase 2)": "Alterações desligadas: esta é a conta real". É o esperado.

9. Abrir Conversões. No quadro "O ficheiro do dashboard de leads" devem aparecer os pedidos da Google ao CSV, às 03:00
   de cada dia. Se aparecer "Sem registos para ler", o dashboard de leads guarda o registo noutra BD:
   1. Ver qual: `docker exec yourbox-leads printenv MONGODB_DB`. Se não mostrar nada, é a `weby`.
   2. Se não for `weby`, pôr esse nome em `MONGO_BD_LEADS` no `.env` e fazer `docker compose up -d`.
   3. Se continuar "Sem registos para ler", o dashboard de leads usa outro Mongo. Diz-me, e a regra do CSV fica parada
      até se resolver; as outras continuam.

10. Em Definições:
    1. Escolher quem recebe os alertas por email.
    2. Carregar em "Receber os alertas neste browser", para o push.
    3. Gravar.
    4. Carregar em "Enviar um aviso de teste" e confirmar que chega o email e a notificação.

11. No PC, deixar de correr o `npm run worker`. Ele gasta a mesma quota da Google que o servidor.

## O link no menu do backoffice

Depois de revistas e aprovadas as alterações da yourbox-next (ramo `feat/link-google-ads`, `docs/entrada-yourbox.md`):

1. Gerar um segredo: `openssl rand -base64 36`.
2. Pô-lo em dois sítios, com o mesmo valor:
   - em `ENTRADA_SEGREDO`, no `.env` desta app;
   - em `ENTRADA_SEGREDO_GADS`, no `.env` da Yourbox (`~/yourbox-next/deploy/comgo/.env`).
3. Aqui: `docker compose up -d yb-gads`.
4. Na Yourbox, actualizar a app nova (o `yb-next-teste`) como de costume. O item "Google Ads" aparece em Administração,
   só para os administradores.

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
