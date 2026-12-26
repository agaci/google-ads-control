import { describe, expect, it } from 'vitest';
import { escolher, idDaConversao, JANELA_DIAS, rfc3339, type Enviada, type LeadParaEnvio } from '@/lib/conversoes/escolher';
import { corpoDoPedido } from '@/lib/conversoes/datamanager';
import { lerEstado } from '@/lib/conversoes/enviar';
import { avaliar, type EntradaVigia } from '@/lib/vigia/regras';

const agora = new Date('2026-12-26T12:00:00Z');
const dias = (n: number) => new Date(agora.getTime() - n * 86_400_000);

function lead(x: Partial<LeadParaEnvio> = {}): LeadParaEnvio {
  return {
    _id: 'lead:1',
    gclid: 'G1',
    clicouEm: dias(10),
    em: dias(10),
    cliente: 'c1',
    jaCliente: false,
    servicos: 2,
    margem: 40,
    primeiroServico: dias(8),
    ...x,
  };
}

describe('o que se manda à Google (fase 5)', () => {
  it('só os clientes novos com margem, um por clique', () => {
    const r = escolher(
      [
        lead(),
        lead({ _id: 'efetiva:1', margem: 10 }), // o mesmo clique: junta-se
        lead({ _id: 'lead:2', gclid: 'G2', jaCliente: true }), // já era cliente: não conta
        lead({ _id: 'lead:3', gclid: 'G3', cliente: null, servicos: 0, primeiroServico: null }), // não deu cliente
        lead({ _id: 'lead:4', gclid: 'G4', margem: 0 }), // sem margem ainda
        lead({ _id: 'lead:5', gclid: '' }),
      ],
      new Map(),
      agora,
    );
    expect(r).toEqual([{ transactionId: idDaConversao('G1'), gclid: 'G1', quando: rfc3339(dias(8)), valor: 50, tipo: 'nova', leads: ['lead:1', 'efetiva:1'] }]);
  });

  it('a conversão é sempre depois do clique; fora da janela de 90 dias, não vai', () => {
    const [r] = escolher([lead({ primeiroServico: dias(12) })], new Map(), agora);
    expect(r.quando).toBe(rfc3339(new Date(dias(10).getTime() + 60_000)));
    expect(escolher([lead({ clicouEm: dias(JANELA_DIAS + 1), em: dias(JANELA_DIAS + 1) })], new Map(), agora)).toEqual([]);
    // Sem a hora do clique, conta a da lead.
    expect(escolher([lead({ clicouEm: null, em: dias(JANELA_DIAS + 1) })], new Map(), agora)).toEqual([]);
  });

  it('depois de enviada, só vai outra vez quando o valor muda (um ajuste, com a mesma hora)', () => {
    const id = idDaConversao('G1');
    const enviada: Enviada = { _id: id, gclid: 'G1', valor: 40, quando: '2026-12-18T09:00:00Z', enviadaEm: dias(7), vezes: 1 };
    expect(escolher([lead()], new Map([[id, enviada]]), agora)).toEqual([]);
    expect(escolher([lead({ margem: 65.5 })], new Map([[id, enviada]]), agora)).toEqual([
      { transactionId: id, gclid: 'G1', quando: '2026-12-18T09:00:00Z', valor: 65.5, tipo: 'ajuste', leads: ['lead:1'] },
    ]);
    // A margem a descer abaixo de 0 fica em 0 (a Google não tira a conversão); uma recusada não se repete.
    expect(escolher([lead({ margem: -5 })], new Map([[id, enviada]]), agora)[0].valor).toBe(0);
    expect(escolher([lead({ margem: 99 })], new Map([[id, { ...enviada, recusada: 'INVALID_GCLID' }]]), agora)).toEqual([]);
  });

  it('o pedido à Data Manager API', () => {
    const [e] = escolher([lead()], new Map(), agora);
    expect(corpoDoPedido([e], '2449277323', '7964209175', true)).toEqual({
      destinations: [{ operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '2449277323' }, productDestinationId: '7964209175' }],
      events: [{ adIdentifiers: { gclid: 'G1' }, eventTimestamp: rfc3339(dias(8)), transactionId: e.transactionId, conversionValue: 40, currency: 'EUR', eventSource: 'WEB' }],
      validateOnly: true,
    });
    expect(e.transactionId).toMatch(/^cli-[0-9a-f]{32}$/);
    // Sem consentimento: como no CSV (decisão do Helder).
    expect(JSON.stringify(corpoDoPedido([e], '1', '2', false))).not.toContain('consent');
  });

  it('lê o estado de um pedido', () => {
    expect(
      lerEstado({
        requestStatusPerDestination: [
          { requestStatus: 'PARTIAL_SUCCESS', eventsIngestionStatus: { recordCount: '9' }, errorInfo: { errorCounts: [{ recordCount: '1', reason: 'INVALID_GCLID', recordIndices: [3] }] } },
        ],
      }),
    ).toEqual({ estado: 'PARTIAL_SUCCESS', aceites: 9, erros: [{ motivo: 'INVALID_GCLID', n: 1, indices: [3] }] });
    expect(lerEstado({})).toEqual({ estado: 'REQUEST_STATUS_UNKNOWN', aceites: 0, erros: [] });
  });

  it('a vigia avisa quando o envio falha ou a Google recusa', () => {
    const base: EntradaVigia = { agora, dias: [], accoes: [], pedidosCsv: null, ultimaSyncOk: agora };
    const chaves = (e: EntradaVigia) => avaliar(e).map((c) => c.chave).filter((c) => c.startsWith('clientes'));
    expect(chaves({ ...base, envioClientes: { erro: null, recusas: [] } })).toEqual([]);
    expect(chaves({ ...base, envioClientes: { erro: 'Data Manager API 403', recusas: [{ motivo: 'INVALID_GCLID', n: 2 }] } })).toEqual(['clientes-envio', 'clientes-recusas']);
  });
});
