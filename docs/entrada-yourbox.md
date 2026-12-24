# A entrada a partir do backoffice da Yourbox

Um item "Google Ads" no menu do backoffice (yourbox-next) abre esta app já com sessão, sem voltar a pedir a password.
Só para os administradores da Yourbox. Quem não vier pelo link entra em `/entrar` com o email e a password da Yourbox.

## Como funciona

1. O administrador carrega em "Google Ads" no menu do backoffice. O link aponta para uma rota da yourbox-next
   (`/api/v1/backoffice/google-ads`), não directamente para esta app.
2. Essa rota confirma a sessão da Yourbox e que a pessoa é administradora da Yourbox. Depois gera uma **senha de
   entrada**, assinada com `ENTRADA_SEGREDO`, válida por 60 segundos e de uso único, e responde com um redireccionamento
   303 para `<GADS_URL>/api/auth/entrada?t=<senha>`.
3. Esta app confere a assinatura, o prazo e que a senha nunca foi usada (`yb_gads.entradasUsadas`). Volta a confirmar
   na weby que a pessoa é administradora e abre uma sessão própria (cookie `gads_sessao`, 7 dias, guardada em
   `yb_gads.sessoes`).

O token de sessão da Yourbox nunca passa num endereço, e uma sessão desta app não abre a plataforma Yourbox.

Formato da senha (`lib/auth/entrada.ts`, com testes em `tests/unit/entrada.test.ts`):

```
base64url(JSON {u: <_id na weby>, exp: <agora + 60 000 ms>, n: <16 bytes ao acaso, base64url>})
  + "." + base64url(HMAC-SHA256(primeira parte, ENTRADA_SEGREDO))
```

## O que falta fazer na yourbox-next

**Ainda não está feito.** Mexe noutro repositório, que está em produção: fica à espera do aval do Helder.

1. Variáveis no `.env.example` e no compose (`deploy/comgo/docker-compose.yml`, serviço `yb-next-teste`):
   `ENTRADA_SEGREDO_GADS` (o mesmo valor do `ENTRADA_SEGREDO` desta app) e `GADS_URL` (`https://ads.yourbox.pt`).
2. A rota `app/api/v1/backoffice/google-ads/route.ts`:

   ```ts
   import { createHmac, randomBytes } from 'node:crypto';
   import { cookies } from 'next/headers';
   import { NextResponse } from 'next/server';
   import { COOKIE_SESSAO } from '@/lib/auth/pedido';
   import { utilizadorDoToken } from '@/lib/auth/sessoes';
   import { papel } from '@/lib/backoffice/menu';
   import { urlPublica } from '@/lib/env';

   // O link "Google Ads" do menu: uma senha de 60 s, de uso único, para a app Google Ads (docs/entrada-yourbox.md lá).
   export async function GET() {
     const segredo = process.env.ENTRADA_SEGREDO_GADS;
     const destino = process.env.GADS_URL;
     const u = await utilizadorDoToken((await cookies()).get(COOKIE_SESSAO)?.value);
     if (!u) return NextResponse.redirect(new URL('/entrar', urlPublica()), 303);
     const admin = papel(u) === 'Administrator' && u.profile?.companyProvider === 'Yourbox';
     if (!admin || !segredo || segredo.length < 32 || !destino) return NextResponse.redirect(new URL('/backoffice', urlPublica()), 303);
     const parte = Buffer.from(JSON.stringify({ u: u._id, exp: Date.now() + 60_000, n: randomBytes(16).toString('base64url') })).toString('base64url');
     const senha = parte + '.' + createHmac('sha256', segredo).update(parte).digest('base64url');
     const r = NextResponse.redirect(destino.replace(/\/+$/, '') + '/api/auth/entrada?t=' + senha, 303);
     r.headers.set('Cache-Control', 'no-store');
     r.headers.set('Referrer-Policy', 'no-referrer');
     return r;
   }
   ```

3. O item no menu (`lib/backoffice/menu.ts`): "Google Ads", só para administradores da Yourbox, a abrir
   `/api/v1/backoffice/google-ads` num separador novo. Na casca, como link normal (`<a>`), não como `<Link>` do Next.
4. Verificar em desenvolvimento: as duas apps a correr (3100 e 3400) com o mesmo segredo nos dois `.env.local`.
   Carregar no item do menu deve abrir a Visão geral desta app já com sessão. Abrir o mesmo endereço segunda vez deve
   dar "link já usado".
