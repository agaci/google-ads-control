// POST /api/escritas: as alterações na conta Google Ads (fase 2), em dois passos.
//   { passo: 'prever', pedido, origem? }              a pré-visualização (a Google valida e não aplica); origem: a
//                                                     proposta do piloto de onde vem ({ relatorio, indice })
//   { passo: 'aplicar', id, confirmouTambem? }        aplica a pré-visualização (a mesma pessoa, até 10 min depois)
// Só administradores, só desta origem, e só se a guarda deixar (conta de teste, ou a real ligada de propósito).

import { adminActual } from '@/lib/auth/pedido';
import { lerPedido } from '@/lib/escrita/accoes';
import { aplicar, prever } from '@/lib/escrita/executar';
import { ErroEscrita } from '@/lib/escrita/guarda';
import { ErroGoogleAds } from '@/lib/gads/api';
import { lerOrigem } from '@/lib/piloto/relatorios';
import { erro, json, origemValida } from '@/lib/http';

export async function POST(req: Request) {
  if (!origemValida(req)) return json(403, { error: 'Pedido recusado.' });
  try {
    const admin = await adminActual();
    if (!admin) return json(401, { error: 'A sessão terminou. Entre de novo.' });
    const corpo = (await req.json().catch(() => null)) as { passo?: string; pedido?: unknown; id?: unknown; confirmouTambem?: unknown; origem?: unknown } | null;
    if (corpo?.passo === 'prever') {
      const p = lerPedido(corpo.pedido);
      if (typeof p === 'string') return json(400, { error: p });
      return json(200, { ok: true, previsao: await prever(p, admin, lerOrigem(corpo.origem)) });
    }
    if (corpo?.passo === 'aplicar' && typeof corpo.id === 'string') {
      return json(200, { ok: true, ...(await aplicar(corpo.id, admin, corpo.confirmouTambem === true)) });
    }
    return json(400, { error: 'Pedido inválido.' });
  } catch (e) {
    if (e instanceof ErroEscrita) return json(409, { error: e.message });
    // A Google sem resposta (ao ler o estado de agora) é como a BD em baixo: tenta-se de novo.
    if (e instanceof ErroGoogleAds || (e instanceof Error && /TimeoutError|aborted|fetch failed/i.test(e.name + e.message))) {
      console.error('[escritas] Google:', e.message);
      return json(503, { error: 'A Google não respondeu como devia: ' + e.message });
    }
    return erro('escritas', e);
  }
}
