// POST /api/avisos: o push deste browser e o aviso de teste, da página Definições.
//   { accao: 'subscrever', subscricao, aparelho }  este browser passa a receber os alertas
//   { accao: 'cancelar', endpoint }                este browser deixa de receber
//   { accao: 'tirar', ref }                        tira outro browser da lista (pela referência que o ecrã mostra)
//   { accao: 'teste' }                             um email e um push só para quem pediu

import { adminActual } from '@/lib/auth/pedido';
import { enviarTeste } from '@/lib/avisos/avisar';
import { cancelarPorRef, cancelarSubscricao, subscrever } from '@/lib/avisos/servidor';
import { subscricaoValida } from '@/lib/avisos/webpush';
import { erro, json, origemValida } from '@/lib/http';

export async function POST(req: Request) {
  if (!origemValida(req)) return json(403, { error: 'Pedido recusado.' });
  try {
    const admin = await adminActual();
    if (!admin) return json(401, { error: 'A sessão terminou. Entre de novo.' });
    const corpo = (await req.json().catch(() => null)) as { accao?: string; subscricao?: unknown; aparelho?: unknown; endpoint?: unknown; ref?: unknown } | null;
    switch (corpo?.accao) {
      case 'subscrever': {
        const s = subscricaoValida(corpo.subscricao);
        if (!s) return json(400, { error: 'Subscrição inválida.' });
        await subscrever(admin, s, typeof corpo.aparelho === 'string' ? corpo.aparelho : '');
        return json(200, { ok: true });
      }
      case 'cancelar': {
        if (typeof corpo.endpoint !== 'string' || !corpo.endpoint.startsWith('https://')) return json(400, { error: 'Pedido inválido.' });
        await cancelarSubscricao(corpo.endpoint);
        return json(200, { ok: true });
      }
      case 'tirar':
        if (typeof corpo.ref !== 'string' || corpo.ref.length > 32) return json(400, { error: 'Pedido inválido.' });
        return (await cancelarPorRef(corpo.ref)) ? json(200, { ok: true }) : json(404, { error: 'Esse browser já não está na lista.' });
      case 'teste':
        return json(200, { ok: true, resultado: await enviarTeste(admin) });
      default:
        return json(400, { error: 'Pedido inválido.' });
    }
  } catch (e) {
    return erro('avisos', e);
  }
}
