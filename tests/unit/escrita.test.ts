import { beforeAll, describe, expect, it } from 'vitest';
import { chaveDoVivo, lerPedido, lerVivo, planear, textoDePalavra, TRAVOES, type Contexto, type Pedido } from '@/lib/escrita/accoes';
import { decidir } from '@/lib/escrita/guarda';
import { configCompleta } from '@/lib/avisos/config';

beforeAll(() => {
  process.env.GADS_CLIENTE_ID = '123-456-7890';
});

const ctx: Contexto = { travoes: TRAVOES, nomeCampanha: 'Search - URGENTE', nomeGrupo: 'Transportadora', alertasCriticos: [] };

describe('a guarda', () => {
  it('só escreve numa conta de teste, ou na real ligada de propósito', () => {
    expect(decidir(true, '1234567890', undefined)).toMatchObject({ ligada: true, teste: true });
    expect(decidir(false, '1234567890', undefined)).toMatchObject({ ligada: false, teste: false });
    expect(decidir(false, '1234567890', 'nao')).toMatchObject({ ligada: false });
    expect(decidir(false, '1234567890', 'sim')).toMatchObject({ ligada: true, teste: false });
    // Sem resposta da Google, não se escreve.
    expect(decidir(null, '1234567890', 'sim')).toMatchObject({ ligada: false });
  });
});

describe('os pedidos do browser', () => {
  it('aceita os pedidos certos e recusa o resto', () => {
    expect(lerPedido({ accao: 'estado', tipo: 'campanha', id: '20973045281', estado: 'PAUSED' })).toEqual({ accao: 'estado', tipo: 'campanha', id: '20973045281', estado: 'PAUSED' });
    expect(lerPedido({ accao: 'estado', tipo: 'palavra', id: '159046013032~19377442', estado: 'ENABLED' })).toMatchObject({ tipo: 'palavra' });
    expect(lerPedido({ accao: 'estado', tipo: 'palavra', id: '19377442', estado: 'ENABLED' })).toBe('Identificador inválido.');
    expect(lerPedido({ accao: 'estado', tipo: 'campanha', id: '1 OR 1=1', estado: 'PAUSED' })).toBe('Identificador inválido.');
    expect(lerPedido({ accao: 'estado', tipo: 'campanha', id: '1', estado: 'REMOVED' })).toBe('Estado inválido.');
    expect(lerPedido({ accao: 'orcamento', campanha: '1', euros: '45,5' })).toEqual({ accao: 'orcamento', campanha: '1', euros: 45.5 });
    expect(typeof lerPedido({ accao: 'orcamento', campanha: '1', euros: '0' })).toBe('string');
    expect(lerPedido({ accao: 'negativa', texto: '  Envios do XICO ', correspondencia: 'PHRASE', campanha: '1' })).toEqual({
      accao: 'negativa',
      texto: 'envios do xico',
      correspondencia: 'PHRASE',
      nivel: 'campanha',
      campanha: '1',
    });
    expect(typeof lerPedido({ accao: 'negativa', texto: 'x', correspondencia: 'PHRASE', nivel: 'grupo', campanha: '1' })).toBe('string');
    expect(lerPedido({ accao: 'apagar' })).toBe('Alteração desconhecida.');
  });

  it('as palavras: até 80 caracteres e 10 palavras, sem símbolos', () => {
    expect(textoDePalavra('Estafeta  Lisboa')).toBe('estafeta lisboa');
    expect(textoDePalavra('a'.repeat(81))).toBeNull();
    expect(textoDePalavra('um dois três quatro cinco seis sete oito nove dez onze')).toBeNull();
    expect(textoDePalavra('envio <script>')).toBeNull();
    expect(textoDePalavra('')).toBeNull();
  });
});

describe('os planos', () => {
  it('pausar uma campanha: a operação, e o travão de "já está"', () => {
    const p = lerPedido({ accao: 'estado', tipo: 'campanha', id: '20973045281', estado: 'PAUSED' }) as Pedido;
    const v = lerVivo(p, [{ campaign: { name: 'Search - URGENTE', status: 'ENABLED' } }]);
    const plano = planear(p, v, ctx);
    expect(plano.titulo).toBe('Pausar campanha «Search - URGENTE»');
    expect(plano.servico).toBe('campaigns');
    expect(plano.operacoes).toEqual([{ update: { resourceName: 'customers/1234567890/campaigns/20973045281', status: 'PAUSED' }, updateMask: 'status' }]);
    expect(plano.linhas).toEqual([{ campo: 'Estado', antes: 'Activa', depois: 'Em pausa' }]);
    expect(plano.bloqueios).toEqual([]);
    expect(planear(p, lerVivo(p, [{ campaign: { name: 'X', status: 'PAUSED' } }]), ctx).bloqueios).toEqual(['Já está em pausa.']);
    expect(planear(p, lerVivo(p, []), ctx).bloqueios[0]).toContain('Não existe');
  });

  it('activar com as conversões a falhar avisa', () => {
    const p = lerPedido({ accao: 'estado', tipo: 'campanha', id: '1', estado: 'ENABLED' }) as Pedido;
    const plano = planear(p, lerVivo(p, [{ campaign: { name: 'X', status: 'PAUSED' } }]), { ...ctx, alertasCriticos: ['Cliques sem conversões há 3 dias úteis'] });
    expect(plano.avisos[0]).toContain('Cliques sem conversões há 3 dias úteis');
  });

  it('o orçamento: micros certos, o máximo, a subida grande e o partilhado', () => {
    const p = lerPedido({ accao: 'orcamento', campanha: '1', euros: '100' }) as Pedido;
    const vivo = [{ campaign: { name: 'Search', campaignBudget: 'customers/1234567890/campaignBudgets/9' }, campaignBudget: { amountMicros: '50000000', referenceCount: '1' } }];
    const plano = planear(p, lerVivo(p, vivo), ctx);
    expect(plano.operacoes).toEqual([{ update: { resourceName: 'customers/1234567890/campaignBudgets/9', amountMicros: '100000000' }, updateMask: 'amountMicros' }]);
    const sp = (t: string) => t.replace(/\s/g, ' ');
    expect([sp(plano.linhas[0].antes), sp(plano.linhas[0].depois)]).toEqual(['50,00 €', '100,00 €']);
    expect(plano.confirmarTambem).toContain('100 %');
    expect(plano.bloqueios).toEqual([]);

    const pequena = planear(lerPedido({ accao: 'orcamento', campanha: '1', euros: '60' }) as Pedido, lerVivo(p, vivo), ctx);
    expect(pequena.confirmarTambem).toBeNull();

    const demais = planear(lerPedido({ accao: 'orcamento', campanha: '1', euros: '200' }) as Pedido, lerVivo(p, vivo), ctx);
    expect(demais.bloqueios[0]).toContain('Acima do máximo');

    const partilhado = [{ ...vivo[0], campaignBudget: { amountMicros: '50000000', explicitlyShared: true, referenceCount: '3' } }];
    expect(planear(p, lerVivo(p, partilhado), ctx).avisos[0]).toBe('Este orçamento é partilhado por 3 campanhas: muda para todas.');
    // 33,33 € → micros múltiplos do cêntimo.
    const quebrado = planear(lerPedido({ accao: 'orcamento', campanha: '1', euros: '33.333' }) as Pedido, lerVivo(p, vivo), ctx);
    expect((quebrado.operacoes[0] as { update: { amountMicros: string } }).update.amountMicros).toBe('33330000');
  });

  it('a negativa: na campanha ou no grupo, sem duplicar, e o aviso da ampla', () => {
    const p = lerPedido({ accao: 'negativa', texto: 'envios do xico', correspondencia: 'PHRASE', campanha: '1' }) as Pedido;
    const plano = planear(p, lerVivo(p, []), ctx);
    expect(plano.servico).toBe('campaignCriteria');
    expect(plano.operacoes).toEqual([{ create: { campaign: 'customers/1234567890/campaigns/1', keyword: { text: 'envios do xico', matchType: 'PHRASE' }, negative: true } }]);
    expect(plano.titulo).toBe('Juntar a negativa "envios do xico" na campanha «Search - URGENTE»');

    const ja = lerVivo(p, [{ campaignCriterion: { negative: true, keyword: { text: 'Envios do Xico', matchType: 'PHRASE' } } }]);
    expect(planear(p, ja, ctx).bloqueios[0]).toContain('Já existe');

    const ampla = lerPedido({ accao: 'negativa', texto: 'gratis', correspondencia: 'BROAD', nivel: 'grupo', campanha: '1', grupo: '22' }) as Pedido;
    const pa = planear(ampla, lerVivo(ampla, [{ adGroupCriterion: { negative: false, keyword: { text: 'envio gratis lisboa', matchType: 'EXACT' } } }]), ctx);
    expect(pa.servico).toBe('adGroupCriteria');
    expect(pa.avisos.join(' ')).toContain('negativa ampla');
    expect(pa.avisos.join(' ')).toContain('[envio gratis lisboa]');
  });

  it('a palavra-chave a partir de um termo', () => {
    const p = lerPedido({ accao: 'palavra', texto: 'estafetas coimbra', correspondencia: 'EXACT', grupo: '22', campanha: '1' }) as Pedido;
    const plano = planear(p, lerVivo(p, []), ctx);
    expect(plano.operacoes).toEqual([{ create: { adGroup: 'customers/1234567890/adGroups/22', keyword: { text: 'estafetas coimbra', matchType: 'EXACT' }, negative: false, status: 'ENABLED' } }]);
    expect(plano.titulo).toBe('Juntar a palavra-chave [estafetas coimbra] no grupo «Transportadora»');
  });

  it('o estado de antes muda a chave (para não aplicar sobre uma conta que mudou)', () => {
    const p = lerPedido({ accao: 'estado', tipo: 'grupo', id: '22', estado: 'PAUSED' }) as Pedido;
    const a = chaveDoVivo(lerVivo(p, [{ adGroup: { name: 'G', status: 'ENABLED' } }]));
    const b = chaveDoVivo(lerVivo(p, [{ adGroup: { name: 'G', status: 'PAUSED' } }]));
    expect(a).not.toBe(b);
  });

  it('os travões nas Definições ficam dentro dos limites', () => {
    expect(configCompleta({}).travoes).toEqual(TRAVOES);
    expect(configCompleta({ travoes: { orcamentoMax: 99999, subidaPct: 'x' } }).travoes).toEqual({ orcamentoMax: 5000, subidaPct: 50 });
  });
});
