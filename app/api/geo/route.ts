// GET /api/geo: as zonas de Portugal que a Google conhece (colecção geo, lida pela sincronização uma vez por mês), para
// a janela das zonas de uma campanha as escolher pelo nome. Só administradores. Lê da nossa BD: não gasta quota.

import { adminActual } from '@/lib/auth/pedido';
import { comPrazo, dbGads } from '@/lib/db';
import { erro, json } from '@/lib/http';
import type { DocGeo } from '@/lib/sync/criterios';

export const dynamic = 'force-dynamic';

/** Por ordem: o país, os distritos e as ilhas, os concelhos, as cidades, e o resto. */
const ORDEM: Record<string, number> = { Country: 0, Region: 1, Municipality: 2, City: 3, District: 4, Neighborhood: 5, 'Postal Code': 6, Airport: 7 };

export async function GET() {
  try {
    if (!(await adminActual())) return json(401, { error: 'A sessão terminou. Entre de novo.' });
    const docs = await (await dbGads()).collection<DocGeo>('geo').find({}, comPrazo({ projection: { nome: 1, completo: 1, tipo: 1 } })).toArray();
    docs.sort((a, b) => (ORDEM[a.tipo] ?? 9) - (ORDEM[b.tipo] ?? 9) || a.nome.localeCompare(b.nome, 'pt'));
    return json(200, { zonas: docs.map((d) => ({ id: d._id, nome: d.nome, completo: d.completo, tipo: d.tipo })) });
  } catch (e) {
    return erro('geo', e);
  }
}
