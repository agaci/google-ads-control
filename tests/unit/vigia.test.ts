import { describe, expect, it } from 'vitest';
import { intervalo, intervaloAnterior } from '@/lib/gads/campanhas';
import { paraAccoes, paraDia, paraResumo, type DocAccao } from '@/lib/sync/consultas';
import { tipoDevido } from '@/lib/sync/sincronizar';
import { deLisboa, diaLisboa, horaLisboa, somarDias } from '@/lib/tempo';
import { avaliar, CONFIG_VIGIA, diaFechado, type DiaConta, type EntradaVigia } from '@/lib/vigia/regras';

describe('tempo (Lisboa)', () => {
  it('converte para a hora de Lisboa no inverno e no verão', () => {
    expect(horaLisboa(new Date('2026-12-24T14:05:00Z'))).toBe('2026-12-24 14:05:00');
    expect(horaLisboa(new Date('2026-07-01T23:30:00Z'))).toBe('2026-07-02 00:30:00');
    expect(diaLisboa(new Date('2026-07-01T23:30:00Z'))).toBe('2026-07-02');
  });
  it('lê uma hora de Lisboa da Google', () => {
    expect(deLisboa('2026-12-23 03:31:47.46556')?.toISOString()).toBe('2026-12-23T03:31:47.465Z');
    expect(deLisboa('2026-07-10 03:31:00')?.toISOString()).toBe('2026-07-10T02:31:00.000Z');
    expect(deLisboa('lixo')).toBeNull();
  });
  it('soma dias através da mudança da hora e do ano', () => {
    expect(somarDias('2026-03-28', 2)).toBe('2026-03-30');
    expect(somarDias('2027-01-01', -1)).toBe('2026-12-31');
  });
});

describe('períodos da visão geral', () => {
  it('"últimos N dias" acaba ontem, como no Google Ads', () => {
    expect(intervalo('LAST_7_DAYS', '2026-12-24')).toEqual({ de: '2026-12-17', ate: '2026-12-23' });
    expect(intervalo('LAST_30_DAYS', '2026-12-24')).toEqual({ de: '2026-11-24', ate: '2026-12-23' });
    expect(intervalo('THIS_MONTH', '2026-12-24')).toEqual({ de: '2026-12-01', ate: '2026-12-24' });
    expect(intervalo('LAST_MONTH', '2026-03-10')).toEqual({ de: '2026-02-01', ate: '2026-02-28' });
  });
  it('compara com o período de antes, do mesmo tamanho', () => {
    expect(intervaloAnterior({ de: '2026-12-17', ate: '2026-12-23' }, 'LAST_7_DAYS')).toEqual({ de: '2026-12-10', ate: '2026-12-16' });
    expect(intervaloAnterior({ de: '2026-11-01', ate: '2026-11-30' }, 'LAST_MONTH')).toEqual({ de: '2026-10-01', ate: '2026-10-31' });
    expect(intervaloAnterior({ de: '2026-03-01', ate: '2026-03-31' }, 'THIS_MONTH')).toEqual({ de: '2026-02-01', ate: '2026-02-28' });
    expect(intervaloAnterior({ de: '2026-12-01', ate: '2026-12-24' }, 'THIS_MONTH')).toEqual({ de: '2026-11-01', ate: '2026-11-24' });
  });
});

describe('sincronização', () => {
  it('passa as linhas da Google para documentos', () => {
    const agora = new Date();
    expect(
      paraDia(
        {
          campaign: { id: '123' },
          segments: { date: '2026-12-23' },
          metrics: { impressions: '900', clicks: '114', costMicros: '119530000', conversions: 27, conversionsByConversionDate: 26.5 },
        },
        agora,
      ),
    ).toMatchObject({ _id: '123:2026-12-23', impressoes: 900, cliques: 114, custo: 119.53, conversoes: 27, conversoesPorData: 26.5, valorConversoes: 0 });

    const r = paraResumo({
      offlineConversionUploadConversionActionSummary: {
        conversionActionId: '77',
        client: 'GOOGLE_ADS_WEB_CLIENT',
        status: 'EXCELLENT',
        totalEventCount: '41',
        successfulEventCount: '41',
        lastUploadDateTime: '2026-12-23 03:31:47.46556',
        dailySummaries: [
          { uploadDate: '2026-12-23 03:31:47.4', successfulCount: '41' },
          { uploadDate: '2026-12-22 03:31:48.3', successfulCount: '37', failedCount: '2' },
        ],
        alerts: [{ error: { conversionUploadError: 'EXPIRED_EVENT' }, errorPercentage: 0.05 }],
      },
    });
    expect(r.accao).toBe('77');
    expect(r.resumo.dias.map((d) => d.dia)).toEqual(['2026-12-22', '2026-12-23']);
    expect(r.resumo.dias[0]).toMatchObject({ hora: '03:31', sucesso: 37, falhados: 2, pendentes: 0 });
    expect(r.resumo.alertas).toEqual([{ erro: 'conversionUploadError.EXPIRED_EVENT', pct: 0.05 }]);
    expect(r.resumo.ultimoEm?.toISOString()).toBe('2026-12-23T03:31:47.465Z');

    const [a] = paraAccoes(
      [{ conversionAction: { id: '77', name: 'Lead Yourbox', status: 'ENABLED', type: 'UPLOAD_CLICKS', includeInConversionsMetric: true, primaryForGoal: true } }],
      [{ offlineConversionUploadConversionActionSummary: { conversionActionId: '77', client: 'GOOGLE_ADS_WEB_CLIENT' } }],
      agora,
    );
    expect(a).toMatchObject({ _id: '77', incluida: true, primaria: true });
    expect(a.carregamentos).toHaveLength(1);
  });

  it('escolhe a leitura: inicial, longa uma vez por dia, senão a da hora', () => {
    const agora = new Date('2026-12-24T14:00:00Z');
    expect(tipoDevido(null, agora)).toBe('inicial');
    expect(tipoDevido({ _id: 'sync', ultimaLonga: new Date('2026-12-24T01:00:00Z') }, agora)).toBe('hora');
    expect(tipoDevido({ _id: 'sync', ultimaLonga: new Date('2026-12-23T17:00:00Z') }, agora)).toBe('longa');
  });
});

// ---------- As regras da vigia ----------

/** Dias úteis com ~120 cliques e ~30 conversões; fins-de-semana quase sem nada (como na conta real). */
function historico(ate: string, n: number, sobre: Partial<Record<string, Partial<DiaConta>>> = {}): DiaConta[] {
  const out: DiaConta[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const data = somarDias(ate, -i);
    const dow = new Date(data + 'T12:00:00Z').getUTCDay();
    const base = dow % 6 === 0 ? { cliques: 3, conversoes: 0 } : { cliques: 120, conversoes: 30 };
    out.push({ data, ...base, ...sobre[data] });
  }
  return out;
}

const leadYourbox = (sobre: Partial<DocAccao> = {}, ultimo = '2026-12-23 03:31:47', estado = 'EXCELLENT'): DocAccao => ({
  _id: '7712121506',
  nome: 'Lead Yourbox',
  estado: 'ENABLED',
  tipo: 'UPLOAD_CLICKS',
  categoria: 'SUBMIT_LEAD_FORM',
  origem: 'WEBSITE',
  primaria: true,
  incluida: true,
  actualizado: new Date(),
  carregamentos: [
    {
      cliente: 'GOOGLE_ADS_WEB_CLIENT',
      estado,
      total: 41,
      sucesso: 41,
      pendentes: 0,
      ultimo,
      ultimoEm: deLisboa(ultimo),
      dias: [{ dia: ultimo.slice(0, 10), hora: '03:31', sucesso: 41, falhados: 0, pendentes: 0 }],
      alertas: [],
    },
  ],
  ...sobre,
});

/** Quinta, 24/12/2026, 14:00 em Lisboa: o dia de hoje na conta real. */
const AGORA = new Date('2026-12-24T14:00:00Z');

function entrada(sobre: Partial<EntradaVigia> = {}): EntradaVigia {
  return {
    agora: AGORA,
    dias: historico('2026-12-24', 40),
    accoes: [leadYourbox()],
    pedidosCsv: [{ at: new Date('2026-12-24T03:00:05Z'), status: 200, rows: 27 }],
    ultimaSyncOk: new Date('2026-12-24T13:30:00Z'),
    ...sobre,
  };
}

const chaves = (e: EntradaVigia) => avaliar(e).map((c) => c.chave);

describe('vigia das conversões', () => {
  it('um dia normal não dá alertas', () => {
    expect(avaliar(entrada())).toEqual([]);
  });

  it('só julga um dia a partir do meio-dia do dia seguinte', () => {
    expect(diaFechado('2026-12-23', new Date('2026-12-24T11:59:00Z'))).toBe(false);
    expect(diaFechado('2026-12-23', new Date('2026-12-24T12:00:00Z'))).toBe(true);
    // No verão, o meio-dia de Lisboa é às 11:00 UTC.
    expect(diaFechado('2026-07-09', new Date('2026-07-10T11:00:00Z'))).toBe(true);
  });

  it('o caso de 3 a 14/12: cliques sem conversões em dias úteis seguidos', () => {
    const zero = { conversoes: 0 };
    const dias = historico('2026-12-24', 40, { '2026-12-21': zero, '2026-12-22': zero, '2026-12-23': zero });
    const [c] = avaliar(entrada({ dias }));
    expect(c.chave).toBe('conversoes-a-zero');
    expect(c.nivel).toBe('critico');
    expect(c.titulo).toBe('Cliques sem conversões há 3 dias úteis');
    expect(c.texto).toContain('Os 120 cliques de qua 23/12 não têm nenhuma conversão');
    expect(c.texto).toContain('25 conversões por 100 cliques');
  });

  it('não acusa ontem antes do meio-dia, nem os fins-de-semana', () => {
    const dias = historico('2026-12-24', 40, { '2026-12-23': { conversoes: 0 } });
    expect(chaves(entrada({ dias, agora: new Date('2026-12-24T09:00:00Z') }))).toEqual([]);
    // Segunda, 28/12, às 09:00: o último dia julgável é sexta (o fim-de-semana tem poucos cliques).
    const fds = historico('2026-12-28', 40);
    const segunda = { agora: new Date('2026-12-28T09:00:00Z'), ultimaSyncOk: new Date('2026-12-28T08:30:00Z'), pedidosCsv: null };
    expect(chaves(entrada({ ...segunda, dias: fds, accoes: [leadYourbox({}, '2026-12-26 03:31:00')] }))).toEqual([]);
  });

  it('avisa quando a taxa cai muito abaixo do habitual', () => {
    const pouco = { conversoes: 6 };
    const dias = historico('2026-12-24', 40, { '2026-12-21': pouco, '2026-12-22': pouco, '2026-12-23': pouco });
    const [c] = avaliar(entrada({ dias }));
    expect(c.chave).toBe('conversoes-abaixo');
    expect(c.nivel).toBe('aviso');
  });

  it('a Google sem carregamentos há mais de 80 h', () => {
    const accoes = [leadYourbox({}, '2026-12-20 03:31:00')];
    expect(chaves(entrada({ accoes }))).toEqual(['carregamento-parado:7712121506']);
    // Sexta 03:31 → segunda 14:00 são 82 h, mas o resumo de sábado já lá está: sem alarme.
    expect(chaves(entrada({ accoes: [leadYourbox({}, '2026-12-26 03:31:00')], agora: new Date('2026-12-28T14:00:00Z'), dias: historico('2026-12-28', 40), pedidosCsv: null, ultimaSyncOk: new Date('2026-12-28T13:30:00Z') }))).toEqual([]);
  });

  it('o diagnóstico da Google e as conversões rejeitadas', () => {
    const a = leadYourbox({}, '2026-12-23 03:31:47', 'NEEDS_ATTENTION');
    a.carregamentos[0].alertas = [{ erro: 'conversionUploadError.UNPARSEABLE_GCLID', pct: 0.12 }];
    a.carregamentos[0].dias = [{ dia: '2026-12-23', hora: '03:31', sucesso: 0, falhados: 30, pendentes: 0 }];
    const cs = avaliar(entrada({ accoes: [a] }));
    expect(cs.map((c) => c.chave)).toEqual([
      'carregamento-estado:7712121506:GOOGLE_ADS_WEB_CLIENT',
      'carregamento-erros:7712121506:GOOGLE_ADS_WEB_CLIENT',
      'carregamento-falhou:7712121506:GOOGLE_ADS_WEB_CLIENT',
    ]);
    expect(cs[1].texto).toContain('UNPARSEABLE_GCLID (12 %)');
  });

  it('nenhuma acção a contar para as Conversões', () => {
    expect(chaves(entrada({ accoes: [leadYourbox({ incluida: false })] }))).toEqual(['sem-accao-principal']);
  });

  it('o lado do dashboard de leads: sem pedido, com erro, vazio', () => {
    expect(chaves(entrada({ pedidosCsv: [{ at: new Date('2026-12-22T03:00:00Z'), status: 200, rows: 30 }] }))).toEqual(['csv-sem-pedido']);
    expect(chaves(entrada({ pedidosCsv: [] }))).toEqual(['csv-sem-pedido']);
    expect(chaves(entrada({ pedidosCsv: [{ at: new Date('2026-12-24T03:00:00Z'), status: 403, rows: null }] }))).toEqual(['csv-erro']);
    expect(chaves(entrada({ pedidosCsv: [{ at: new Date('2026-12-24T03:00:00Z'), status: 200, rows: 0 }] }))).toEqual(['csv-vazio']);
    // Vazio depois de um domingo é normal.
    expect(chaves(entrada({ pedidosCsv: [{ at: new Date('2026-12-21T03:00:00Z'), status: 200, rows: 0 }], agora: new Date('2026-12-21T14:00:00Z'), dias: historico('2026-12-21', 40), ultimaSyncOk: new Date('2026-12-21T13:30:00Z'), accoes: [leadYourbox({}, '2026-12-19 03:31:00')] }))).toEqual([]);
    // Vazio depois de um dia útil sem cliques (um feriado, as campanhas em pausa) também é normal.
    const semCliques = entrada({ pedidosCsv: [{ at: new Date('2026-12-24T03:00:00Z'), status: 200, rows: 0 }] });
    semCliques.dias = semCliques.dias.map((d) => (d.data === '2026-12-23' ? { ...d, cliques: 3 } : d));
    expect(chaves(semCliques)).not.toContain('csv-vazio');
    // Sem registos para ler (a cópia local): a regra não corre.
    expect(chaves(entrada({ pedidosCsv: null }))).toEqual([]);
  });

  it('a sincronização parada', () => {
    expect(chaves(entrada({ ultimaSyncOk: new Date('2026-12-24T09:00:00Z') }))).toEqual(['sync-parada']);
    expect(chaves(entrada({ ultimaSyncOk: null }))).toEqual(['sync-parada']);
  });

  it('anúncios activos reprovados e campanhas limitadas pelo orçamento', () => {
    const reprovados = [{ id: 'g~1', campanha: 'Search - URGENTE', grupo: 'Transportadora', titulo: 'Envios urgentes em 1 hora', politicas: ['DESTINATION_NOT_WORKING'] }];
    const [a, b] = avaliar(entrada({ reprovados, limitadas: [{ id: '20973045281', nome: 'Search - URGENTE' }] }));
    expect(a).toMatchObject({ chave: 'anuncios-reprovados', nivel: 'aviso', titulo: 'Um anúncio activo foi reprovado' });
    expect(a.texto).toContain('"Envios urgentes em 1 hora" (Search - URGENTE · Transportadora; DESTINATION_NOT_WORKING)');
    expect(b).toMatchObject({ chave: 'campanha-limitada:20973045281', nivel: 'aviso' });
    expect(chaves(entrada({ reprovados: [], limitadas: [] }))).toEqual([]);
  });

  it('os limites vêm da configuração', () => {
    expect(CONFIG_VIGIA.minCliques).toBe(20);
    const dias = historico('2026-12-24', 40, { '2026-12-23': { cliques: 15, conversoes: 0 } });
    expect(chaves(entrada({ dias }))).toEqual([]);
    expect(chaves(entrada({ dias, config: { ...CONFIG_VIGIA, minCliques: 10 } }))).toEqual(['conversoes-a-zero']);
  });
});
