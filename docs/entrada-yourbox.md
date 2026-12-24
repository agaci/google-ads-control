# A entrada a partir do backoffice da Yourbox

Um item "Google Ads" no menu do backoffice (yourbox-next) abre esta app já com sessão, sem voltar a pedir a password.
Só para os administradores da Yourbox. Quem não vier pelo link entra em `/entrar` com o email e a password da Yourbox.

## Como funciona

1. O administrador carrega em "Google Ads" no menu do backoffice (secção Administração). O link abre num separador
   novo e aponta para uma rota da yourbox-next (`/api/v1/backoffice/google-ads`), não directamente para esta app.
2. Essa rota confirma a sessão da Yourbox e que a pessoa é administradora da Yourbox. Depois gera uma **senha de
   entrada**, assinada com `ENTRADA_SEGREDO_GADS`, válida por 60 segundos e de uso único, e responde com um
   redireccionamento 303 para `<GADS_URL>/api/auth/entrada?t=<senha>`.
3. Esta app confere a assinatura (com `ENTRADA_SEGREDO`, o mesmo valor), o prazo e que a senha nunca foi usada
   (`yb_gads.entradasUsadas`). Volta a confirmar na weby que a pessoa é administradora e abre uma sessão própria (cookie
   `gads_sessao`, 7 dias, guardada em `yb_gads.sessoes`).

O token de sessão da Yourbox nunca passa num endereço, e uma sessão desta app não abre a plataforma Yourbox.

Formato da senha (`lib/auth/entrada.ts` aqui, `lib/backoffice/googleAds.ts` lá, com testes dos dois lados):

```
base64url(JSON {u: <_id na weby>, exp: <agora + 60 000 ms>, n: <16 bytes ao acaso, base64url>})
  + "." + base64url(HMAC-SHA256(primeira parte, segredo))
```

## O lado da yourbox-next

Feito a 24/12/2026 no ramo `feat/link-google-ads`, no worktree `C:\projects\yourbox-next\.wt-google-ads` (a partir do
`main`). **Ainda sem commit**, à espera da revisão do Helder.

| Ficheiro | O quê |
|----------|-------|
| `lib/backoffice/googleAds.ts` (novo) | `senhaGoogleAds()` e `entradaGoogleAds()`: assina a senha e monta o endereço |
| `app/api/v1/backoffice/google-ads/route.ts` (novo) | a rota do link: sem sessão → `/entrar`; sem permissão ou sem configuração → `/backoffice` |
| `lib/backoffice/menu.ts` | `podeUsarGoogleAds()`: administrador da Yourbox, permissão `googleAds`, e só com `GADS_URL` e o segredo configurados; o item fica na secção Administração |
| `lib/backoffice/rotas.ts` | `googleAds` → `/api/v1/backoffice/google-ads` |
| `lib/backoffice/menuCatalogo.ts` | `googleAds` no catálogo, para se poder tirar a permissão na ficha do utilizador |
| `app/backoffice/_casca/Casca.tsx` | os links do menu para rotas da API são `<a target="_blank">` e nunca `<Link>`: o `<Link>` pré-carrega o endereço, e cada pré-carregamento gastava uma senha |
| `tests/unit/googleAds.test.ts` (novo) | quem vê o item, o formato da senha, o endereço |
| `.env.example`, `deploy/comgo/docker-compose.yml`, `CLAUDE.md` | as variáveis `GADS_URL` e `ENTRADA_SEGREDO_GADS`, e a secção "A app Google Ads" |

Verificado em desenvolvimento, com as duas apps a correr sobre a cópia local:

- typecheck sem erros;
- os 131 ficheiros de testes passam (935 testes);
- o item aparece no menu como link para um separador novo;
- o link abre a Visão geral desta app já com sessão;
- o mesmo link outra vez dá "link já usado";
- sem sessão na Yourbox, vai para `/entrar`.

## Pôr em produção (depois do commit e do merge na yourbox-next)

1. Gerar o segredo no servidor: `openssl rand -base64 36`.
2. Pô-lo nos dois `.env`:
   - `ENTRADA_SEGREDO_GADS=` em `~/yourbox-next/deploy/comgo/.env`;
   - `ENTRADA_SEGREDO=` em `~/google-ads-control/deploy/comgo/.env`.
3. Actualizar a Yourbox: `git pull` e `docker compose up -d --build yb-next-teste`.
4. Com a app Google Ads também no ar, o item "Google Ads" aparece aos administradores da Yourbox.
