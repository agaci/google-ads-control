// POST /api/piloto: o piloto automático (docs/piloto.md).
//   { accao: 'definicoes', config }        grava as Definições do piloto (o modo sozinho só depois dos dias de ensaio)
//   { accao: 'parar' }                     o botão Parar: o modo passa a desligado
//   { accao: 'correr' }                    o botão Correr agora: o worker faz uma volta no minuto seguinte
//   { accao: 'rejeitar', relatorio, indice }  uma proposta que não se vai aplicar
// Aprovar uma proposta é uma alteração normal (/api/escritas, com a origem). Só administradores, só desta origem.

import { adminActual } from '@/lib/auth/pedido';
import { erro, json, origemValida } from '@/lib/http';
import { configPilotoCompleta, DIAS_ANTES_DE_SOZINHO } from '@/lib/piloto/config';
import { gravarConfigPiloto, lerConfigPiloto, lerOrigem, marcarProposta, pararPiloto, pedirVolta, primeiroRelatorioEnsaiado } from '@/lib/piloto/relatorios';

export async function POST(req: Request) {
  if (!origemValida(req)) return json(403, { error: 'Pedido recusado.' });
  try {
    const admin = await adminActual();
    if (!admin) return json(401, { error: 'A sessão terminou. Entre de novo.' });
    const corpo = (await req.json().catch(() => null)) as { accao?: string; config?: unknown; relatorio?: unknown; indice?: unknown } | null;
    const quem = admin.nome || admin.email;
    switch (corpo?.accao) {
      case 'definicoes': {
        const c = configPilotoCompleta(corpo.config);
        const antes = await lerConfigPiloto();
        if (c.modo === 'sozinho' && antes.modo !== 'sozinho') {
          const primeiro = await primeiroRelatorioEnsaiado();
          const abre = primeiro ? new Date(primeiro.getTime() + DIAS_ANTES_DE_SOZINHO * 86_400_000) : null;
          if (!abre || abre > new Date()) {
            return json(409, {
              error:
                'O modo sozinho só abre depois de ' + DIAS_ANTES_DE_SOZINHO + ' dias de relatórios em sombra ou aprovação' +
                (abre ? ' (a ' + abre.toLocaleDateString('pt-PT', { timeZone: 'Europe/Lisbon' }) + ').' : '. Comece pela sombra.'),
            });
          }
        }
        await gravarConfigPiloto(c, admin);
        return json(200, { ok: true, config: c });
      }
      case 'parar':
        await pararPiloto(admin);
        return json(200, { ok: true });
      case 'correr':
        await pedirVolta(admin);
        return json(200, { ok: true });
      case 'rejeitar': {
        const o = lerOrigem({ relatorio: corpo.relatorio, indice: corpo.indice });
        if (!o) return json(400, { error: 'Pedido inválido.' });
        if (!(await marcarProposta(o, 'rejeitada', quem))) return json(409, { error: 'Esta proposta já foi tratada.' });
        return json(200, { ok: true });
      }
      default:
        return json(400, { error: 'Pedido inválido.' });
    }
  } catch (e) {
    return erro('piloto', e);
  }
}
