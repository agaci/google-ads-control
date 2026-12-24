import { describe, expect, it } from 'vitest';
import { JANELAS } from '@/lib/sync/sincronizar';
import { paraAnuncio, paraAlteracao, paraDiaPalavra, paraDiaTermo, paraHora, paraPalavra } from '@/lib/sync/estrutura';
import { diasDaSemanaNoIntervalo } from '@/lib/leitura';

const agora = new Date('2026-12-24T15:00:00Z');

describe('o resto da conta', () => {
  it('palavras-chave: o id junta o grupo e o critério, e a qualidade pode faltar', () => {
    const p = paraPalavra(
      {
        adGroupCriterion: { criterionId: '19377442', keyword: { text: 'transportadora', matchType: 'BROAD' }, status: 'PAUSED', negative: false, effectiveCpcBidMicros: '750000' },
        adGroup: { id: '159046013032' },
        campaign: { id: '20973045281' },
      },
      agora,
    );
    expect(p).toMatchObject({ _id: '159046013032~19377442', texto: 'transportadora', correspondencia: 'BROAD', qualidade: null, cpcEfectivo: 0.75, negativa: false });
    const d = paraDiaPalavra(
      { adGroupCriterion: { criterionId: '50580727' }, adGroup: { id: '184573598845' }, campaign: { id: '1' }, segments: { date: '2026-12-22' }, metrics: { clicks: '20', costMicros: '21925667', conversions: 3 } },
      agora,
    );
    expect(d).toMatchObject({ _id: '184573598845~50580727:2026-12-22', palavra: '184573598845~50580727', cliques: 20, custo: 21.925667, conversoes: 3 });
  });

  it('termos: a palavra que o activou liga-se à palavra-chave, e o id é estável', () => {
    const linha = {
      searchTermView: { searchTerm: 'agencias de transporte terrestre', status: 'NONE' },
      segments: { date: '2026-12-23', keyword: { info: { text: 'transportadoras', matchType: 'BROAD' }, adGroupCriterion: 'customers/2449277323/adGroupCriteria/184573598845~50580727' } },
      adGroup: { id: '184573598845' },
      campaign: { id: '20973045281' },
      metrics: { clicks: '2', costMicros: '1640000', conversions: 0.666666 },
    };
    const t = paraDiaTermo(linha, agora);
    expect(t).toMatchObject({ termo: 'agencias de transporte terrestre', palavra: '184573598845~50580727', palavraTexto: 'transportadoras', cliques: 2, custo: 1.64 });
    expect(paraDiaTermo(linha, new Date())._id).toBe(t._id);
    expect(paraDiaTermo({ ...linha, segments: { ...linha.segments, date: '2026-12-22' } }, agora)._id).not.toBe(t._id);
  });

  it('horas: o dia da semana sai da data', () => {
    expect(paraHora({ campaign: { id: '1' }, segments: { date: '2026-12-22', hour: 8 }, metrics: { clicks: '10' } }, agora)).toMatchObject({ _id: '1:2026-12-22:8', hora: 8, diaSemana: 2, cliques: 10 });
  });

  it('alterações: o antes e o depois de cada campo mudado', () => {
    const a = paraAlteracao(
      {
        changeEvent: {
          resourceName: 'customers/2449277323/changeEvents/1798101956405407~0~0',
          changeDateTime: '2026-12-24 08:45:56.405407',
          changeResourceType: 'CAMPAIGN',
          clientType: 'GOOGLE_ADS_WEB_CLIENT',
          userEmail: 'alguem@exemplo.pt',
          oldResource: { campaign: { status: 'ENABLED', maximizeConversions: { targetCpaMicros: '5000000' } } },
          newResource: { campaign: { status: 'PAUSED', maximizeConversions: { targetCpaMicros: '4000000' } } },
          resourceChangeOperation: 'UPDATE',
          changedFields: 'status,maximize_conversions.target_cpa_micros',
          campaign: 'customers/2449277323/campaigns/20973045281',
        },
      },
      agora,
    );
    expect(a.em.toISOString()).toBe('2026-12-24T08:45:56.405Z');
    expect(a.campanha).toBe('20973045281');
    expect(a.mudancas).toEqual([
      { campo: 'status', antes: 'ENABLED', depois: 'PAUSED' },
      { campo: 'maximize_conversions.target_cpa_micros', antes: '5000000', depois: '4000000' },
    ]);
  });

  it('anúncios: os títulos com o desempenho e a posição fixada', () => {
    const a = paraAnuncio(
      {
        adGroupAd: {
          status: 'ENABLED',
          adStrength: 'GOOD',
          policySummary: { approvalStatus: 'APPROVED', reviewStatus: 'REVIEWED' },
          ad: {
            id: '688950958219',
            type: 'RESPONSIVE_SEARCH_AD',
            finalUrls: ['https://www.yourbox.com.pt/'],
            responsiveSearchAd: { headlines: [{ text: 'Envios urgentes em 1 hora', assetPerformanceLabel: 'GOOD', pinnedField: 'HEADLINE_1' }], path1: 'urgente' },
          },
        },
        adGroup: { id: '159189448058' },
        campaign: { id: '20973045281' },
      },
      agora,
    );
    expect(a).toMatchObject({ _id: '159189448058~688950958219', forca: 'GOOD', aprovacao: 'APPROVED', caminho: 'urgente', politicas: [] });
    expect(a.titulos).toEqual([{ texto: 'Envios urgentes em 1 hora', desempenho: 'GOOD', fixado: 'HEADLINE_1' }]);
  });

  it('as janelas: as alterações nunca pedem mais de 30 dias', () => {
    for (const t of ['hora', 'longa', 'inicial'] as const) expect(JANELAS.alteracoes[t]).toBeLessThanOrEqual(30);
    expect(diasDaSemanaNoIntervalo({ de: '2026-12-17', ate: '2026-12-23' })).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(diasDaSemanaNoIntervalo({ de: '2026-11-24', ate: '2026-12-23' }).reduce((a, b) => a + b, 0)).toBe(30);
  });
});
