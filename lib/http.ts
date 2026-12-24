// Respostas JSON e tratamento de erros comuns às rotas da API.
//
// Regra herdada da yourbox-next: as rotas nunca respondem 502 nem 504. Na produção, a Cloudflare troca essas respostas
// pela página de erro dela e a mensagem perde-se. BD ou Google sem resposta → 503.

import { MongoNetworkError, MongoOperationTimeoutError, MongoServerError, MongoServerSelectionError } from 'mongodb';
import { NextResponse } from 'next/server';
import { urlPublica } from './env';

export function json(status: number, dados: unknown): NextResponse {
  return NextResponse.json(dados, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function bdEmBaixo(e: unknown): boolean {
  return (
    e instanceof MongoServerSelectionError ||
    e instanceof MongoNetworkError ||
    e instanceof MongoOperationTimeoutError ||
    (e instanceof MongoServerError && e.code === 50) // 50 = MaxTimeMSExpired
  );
}

/** BD em baixo ou lenta → 503 (pode tentar-se de novo); o resto → 500. */
export function erro(rota: string, e: unknown): NextResponse {
  const semBd = bdEmBaixo(e);
  console.error('[' + rota + ']', semBd ? 'BD indisponível:' : 'erro:', e instanceof Error ? e.message : e);
  return semBd
    ? json(503, { error: 'Serviço temporariamente indisponível. Tente de novo dentro de momentos.' })
    : json(500, { error: 'Erro interno do servidor' });
}

/** IP do cliente. Atrás da Cloudflare vale o cf-connecting-ip (o x-forwarded-for pode vir inventado). */
export function ipDoPedido(req: Request): string {
  const h = req.headers;
  return h.get('cf-connecting-ip')?.trim() || h.get('x-forwarded-for')?.split(',')[0].trim() || h.get('x-real-ip') || 'local';
}

/**
 * Os POST só se aceitam desta própria app. O cookie é SameSite=Lax, o que já trava quase tudo; isto fecha o resto
 * (um formulário noutro subdomínio do yourbox.pt conta como o mesmo "site" para o SameSite).
 */
export function origemValida(req: Request): boolean {
  const origem = req.headers.get('origin');
  if (!origem) return false;
  try {
    return new URL(origem).origin === new URL(urlPublica()).origin;
  } catch {
    return false;
  }
}
