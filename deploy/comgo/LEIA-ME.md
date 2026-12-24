# A app Google Ads no servidor do comgo

Dois contentores, `yb-gads` (a app) e `yb-gads-worker` (a sincronização com a Google e a vigia das conversões), ao lado dos da Yourbox, no Ubuntu (WSL) do servidor. Publicado em `https://ads.yourbox.pt` pelo
túnel `comgo` da Cloudflare. Usa o Mongo da Yourbox (`yb-mongo-teste`): lê da `weby` e escreve na `yb_gads`.

## Primeira instalação

1. No Ubuntu do servidor: `cd ~ && git clone <endereço do repositório google-ads-control> && cd google-ads-control/deploy/comgo`
2. `cp .env.example .env` e preencher:
   - `REDE_TUNEL`: o mesmo do `.env` da Yourbox (o comando para o saber está no ficheiro);
   - `ENTRADA_SEGREDO`: gerar com `openssl rand -base64 36` e pôr **o mesmo valor** no `.env` da Yourbox
     (`~/yourbox-next/deploy/comgo/.env`; ver `docs/entrada-yourbox.md`);
   - `MAIL_URL`: o mesmo valor do `.env` da Yourbox, para os emails dos alertas. Sem ele, os emails ficam só no registo.
3. Confirmar o nome da rede da Yourbox: `docker network ls | grep interna` deve mostrar `yb-teste_interna`. Se for
   outro, pô-lo em `REDE_YOURBOX` no `.env`.
4. A chave da Google: `mkdir -p segredos` e copiar para lá o ficheiro JSON da conta de serviço com o nome
   `gads-conta-servico.json` (passo 7 de `docs/fase0-acessos.md`). Depois: `chmod 644 segredos/gads-conta-servico.json`
   (o contentor corre com o utilizador `node` e tem de o conseguir ler).
5. `docker compose up -d --build` (a primeira compilação demora uns minutos). Ver: `docker compose ps`,
   `docker logs --tail 50 yb-gads` e `docker logs --tail 50 yb-gads-worker`. O worker sincroniza logo ao arrancar (a
   primeira vez traz 400 dias) e escreve no log uma linha por volta: `sincronização inicial ok, 10 operações`.
   Confirmar a BD do dashboard de leads: o registo dos pedidos ao CSV (`conversionExportLog`) tem de estar no mesmo
   Mongo. Se o `MONGODB_DB` do `yourbox-leads` não for `weby`, pô-lo em `MONGO_BD_LEADS` no `.env`. Se o
   dashboard de leads usar outro Mongo, a página Conversões diz "Sem registos para ler" e essa regra fica parada.
6. Na Cloudflare (túnel `comgo` → Routes → Add route → Published application): `ads.yourbox.pt` → `http://yb-gads:3400`.
   Recomendo protegê-lo também com o Cloudflare Access (só os emails dos administradores), como o `espelho.yourbox.pt`.
7. Abrir `https://ads.yourbox.pt/ligacao`, entrar com o email e a password da Yourbox, e ver se os quatro passos estão
   a verde e se a Sincronização mostra a primeira volta.
8. Em Definições: escolher quem recebe os alertas por email, carregar em "Receber os alertas neste browser" para o push,
   gravar, e carregar em "Enviar um aviso de teste".

## Actualizar

`cd ~/google-ads-control && git pull && cd deploy/comgo && docker compose up -d --build`

## Se algo correr mal

- `docker logs --tail 100 yb-gads`: os erros da app ficam aqui.
- `docker logs --tail 100 yb-gads-worker`: cada sincronização, as operações gastas, e cada alerta que abre ou fecha.
- `docker exec yb-gads-worker node .worker/worker.mjs --uma --longa`: uma volta já, relendo os últimos 30 dias.
- A página `/ligacao` diz em que passo falha a ligação à Google, e o que fazer.
- `/api/saude` responde `{"ok":true}` se a app e a BD estiverem bem.
