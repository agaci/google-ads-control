// GET /api/saude: para o healthcheck do Docker. Só diz se a app responde e se a BD responde; nada sobre a Google.

import { dbGads } from '@/lib/db';
import { json } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    // O prazo é o da ligação (serverSelectionTimeoutMS e socketTimeoutMS em lib/db.ts).
    await (await dbGads()).command({ ping: 1 });
    return json(200, { ok: true });
  } catch {
    return json(503, { ok: false, bd: 'sem resposta' });
  }
}
