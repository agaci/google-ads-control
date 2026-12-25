import { describe, expect, it } from 'vitest';
import { atribuir, normalizar, numero, type LeadParaAtribuir, type Servico, type Utilizador } from '@/lib/negocio/atribuir';
import { paraClique, gaqlCliques } from '@/lib/sync/cliques';

const d = (s: string) => new Date(s);
const lead = (chave: string, em: string, telefone: string | null, email: string | null = null): LeadParaAtribuir => ({ chave, em: d(em), telefone, email });
const user = (id: string, telefone: string | null, email: string | null, criadoEm: string | null): Utilizador => ({ id, telefone, email, criadoEm: criadoEm ? d(criadoEm) : null });
const serv = (id: string, cliente: string, em: string, preco: number, custo: number | null = preco / 2): Servico => ({ id, cliente, em: d(em), preco, custo });

describe('normalizar', () => {
  it('telefone: os últimos 9 algarismos, com ou sem indicativo e espaços', () => {
    expect(normalizar.telefone('+351 912 345 678')).toBe('912345678');
    expect(normalizar.telefone('00351912345678')).toBe('912345678');
    expect(normalizar.telefone('912345678')).toBe('912345678');
    expect(normalizar.telefone('12345')).toBeNull();
    expect(normalizar.telefone(undefined)).toBeNull();
  });
  it('email: minúsculas, e só se parecer um email', () => {
    expect(normalizar.email('  Ana@Exemplo.PT ')).toBe('ana@exemplo.pt');
    expect(normalizar.email('ana')).toBeNull();
  });
  it('numero: aceita texto, como o price do Meteor', () => {
    expect(numero('17,5')).toBe(17.5);
    expect(numero(12)).toBe(12);
    expect(numero('')).toBeNull();
  });
});

describe('atribuir', () => {
  it('liga pelo telefone, conta só os serviços depois da lead, e a margem só com custo', () => {
    const r = atribuir(
      [lead('L1', '2026-11-01T10:00:00Z', '912345678')],
      [user('U1', '912345678', null, '2026-11-01T10:30:00Z')],
      [
        serv('S0', 'U1', '2026-10-30T10:00:00Z', 50), // antes da lead: não conta
        serv('S1', 'U1', '2026-11-02T10:00:00Z', 40, 25),
        serv('S2', 'U1', '2026-11-10T10:00:00Z', 30, null), // sem custo: receita sim, margem não
        serv('S3', 'U1', '2026-11-11T10:00:00Z', 0), // a 0 €: não conta
      ],
    ).get('L1')!;
    expect(r).toMatchObject({ cliente: 'U1', jaCliente: false, servicos: 2, receita: 70, margem: 15, servicosSemCusto: 1 });
    expect(r.primeiroServico?.toISOString()).toBe('2026-11-02T10:00:00.000Z');
  });

  it('sem telefone que bata, tenta o email; sem nada, fica sem cliente', () => {
    const us = [user('U1', '911111111', 'ana@x.pt', '2026-11-01T00:00:00Z')];
    const r = atribuir([lead('L1', '2026-11-01T10:00:00Z', '999999999', 'ana@x.pt'), lead('L2', '2026-11-01T10:00:00Z', null, null)], us, []);
    expect(r.get('L1')!.cliente).toBe('U1');
    expect(r.get('L2')!.cliente).toBeNull();
  });

  it('já era cliente: a conta existia mais de um dia antes da lead', () => {
    const r = atribuir([lead('L1', '2026-11-10T10:00:00Z', '912345678')], [user('U1', '912345678', null, '2025-01-01T00:00:00Z')], []);
    expect(r.get('L1')!.jaCliente).toBe(true);
  });

  it('várias leads do mesmo cliente: cada serviço vai para a última lead antes dele, uma só vez', () => {
    const r = atribuir(
      [lead('L1', '2026-11-01T10:00:00Z', '912345678'), lead('L2', '2026-11-20T10:00:00Z', '912345678')],
      [user('U1', '912345678', null, '2026-11-01T11:00:00Z')],
      [serv('S1', 'U1', '2026-11-05T10:00:00Z', 10), serv('S2', 'U1', '2026-11-25T10:00:00Z', 20), serv('S2', 'U1', '2026-11-25T10:00:00Z', 20)],
    );
    expect(r.get('L1')).toMatchObject({ servicos: 1, receita: 10 });
    expect(r.get('L2')).toMatchObject({ servicos: 1, receita: 20 });
  });

  it('o horizonte: serviços mais de 365 dias depois da lead não contam', () => {
    const r = atribuir([lead('L1', '2025-01-01T10:00:00Z', '912345678')], [user('U1', '912345678', null, null)], [serv('S1', 'U1', '2026-06-01T10:00:00Z', 10)]);
    expect(r.get('L1')!.servicos).toBe(0);
  });

  it('dois utilizadores com o mesmo telefone: fica o mais antigo', () => {
    const r = atribuir(
      [lead('L1', '2026-11-01T10:00:00Z', '912345678')],
      [user('U2', '912345678', null, '2026-10-01T00:00:00Z'), user('U1', '912345678', null, '2024-01-01T00:00:00Z')],
      [],
    );
    expect(r.get('L1')!.cliente).toBe('U1');
  });
});

describe('cliques', () => {
  it('um dia por consulta, e só datas válidas', () => {
    expect(gaqlCliques('2026-12-23')).toContain("segments.date = '2026-12-23'");
    expect(() => gaqlCliques("2026-12-23' OR 1=1")).toThrow();
  });
  it('a palavra e o anúncio com os _id das outras colecções', () => {
    const c = paraClique(
      {
        campaign: { id: '209' },
        adGroup: { id: '159' },
        segments: { date: '2026-12-23', clickType: 'URL_CLICKS' },
        clickView: { gclid: 'G1', keyword: 'customers/2/adGroupCriteria/159~334', adGroupAd: 'customers/2/adGroupAds/159~688', keywordInfo: { text: 'envio urgente', matchType: 'BROAD' } },
      },
      d('2026-12-24T00:00:00Z'),
    );
    expect(c).toMatchObject({ _id: 'G1', data: '2026-12-23', campanha: '209', grupo: '159', palavra: '159~334', anuncio: '159~688', palavraTexto: 'envio urgente', tipo: 'URL_CLICKS' });
  });
});
