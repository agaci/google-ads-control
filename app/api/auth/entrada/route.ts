// GET /api/auth/entrada?t=<senha>: a chegada pelo link do backoffice da Yourbox (lib/auth/entrada.ts,
// docs/entrada-yourbox.md). Confere a senha, abre uma sessão e segue para a visão geral. Qualquer recusa volta à página
// de entrada com o motivo.

import { NextResponse } from 'next/server';
import { gastarEntrada, lerEntrada, segredoEntrada } from '@/lib/auth/entrada';
import { abrirSessao, COOKIE_SESSAO, OPCOES_COOKIE } from '@/lib/auth/sessoes';
import { eAdminYourbox, porId } from '@/lib/auth/utilizadores';
import { urlPublica } from '@/lib/env';
import { ipDoPedido } from '@/lib/http';

function ir(caminho: string): NextResponse {
  const r = NextResponse.redirect(new URL(caminho, urlPublica()), 303);
  r.headers.set('Cache-Control', 'no-store');
  return r;
}

export async function GET(req: Request) {
  const segredo = segredoEntrada();
  if (!segredo) return ir('/entrar?erro=indisponivel');
  const senha = new URL(req.url).searchParams.get('t') ?? '';
  const lida = lerEntrada(senha, segredo);
  if (lida === 'expirada') return ir('/entrar?erro=expirada');
  if (typeof lida === 'string') return ir('/entrar?erro=invalida');

  try {
    if (!(await gastarEntrada(lida))) return ir('/entrar?erro=usada');
    const u = await porId(lida.u);
    if (!u || !eAdminYourbox(u)) return ir('/entrar?erro=recusado');
    const token = await abrirSessao(u._id, 'yourbox', ipDoPedido(req));
    const r = ir('/');
    r.cookies.set(COOKIE_SESSAO, token, OPCOES_COOKIE);
    return r;
  } catch (e) {
    console.error('[auth/entrada]', e instanceof Error ? e.message : e);
    return ir('/entrar?erro=servidor');
  }
}
