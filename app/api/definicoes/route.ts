// POST /api/definicoes: grava as Definições dos avisos (quem recebe, por onde, e os limites da vigia). Só
// administradores; a origem tem de ser esta app.

import { adminActual } from '@/lib/auth/pedido';
import { configCompleta } from '@/lib/avisos/config';
import { administradores, gravarConfig } from '@/lib/avisos/servidor';
import { erro, json, origemValida } from '@/lib/http';

export async function POST(req: Request) {
  if (!origemValida(req)) return json(403, { error: 'Pedido recusado.' });
  try {
    const admin = await adminActual();
    if (!admin) return json(401, { error: 'A sessão terminou. Entre de novo.' });
    const corpo = (await req.json().catch(() => null)) as { config?: unknown } | null;
    if (!corpo?.config) return json(400, { error: 'Pedido inválido.' });
    const c = configCompleta(corpo.config);
    // Só se recebem emails sendo administrador da Yourbox.
    const ids = new Set((await administradores()).map((a) => a.id));
    c.emails = c.emails.filter((id) => ids.has(id));
    await gravarConfig(c, admin);
    return json(200, { ok: true, config: c });
  } catch (e) {
    return erro('definicoes', e);
  }
}
