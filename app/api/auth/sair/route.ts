// POST /api/auth/sair: fecha a sessão desta app (a da Yourbox continua aberta).

import { cookies } from 'next/headers';
import { COOKIE_SESSAO, fecharSessao } from '@/lib/auth/sessoes';
import { erro, json, origemValida } from '@/lib/http';

export async function POST(req: Request) {
  if (!origemValida(req)) return json(403, { error: 'Pedido recusado.' });
  try {
    const jar = await cookies();
    const token = jar.get(COOKIE_SESSAO)?.value;
    if (token) await fecharSessao(token);
    jar.delete(COOKIE_SESSAO);
    return json(200, { ok: true });
  } catch (e) {
    return erro('auth/sair', e);
  }
}
