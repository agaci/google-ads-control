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
    expect(configCompleta({ travoes: { orcamentoMax: 99999, subidaPct: 'x', cpcMax: 2.555 } }).travoes).toEqual({ orcamentoMax: 5000, subidaPct: 50, cpcMax: 2.56 });
    // Uma configuração gravada antes da fase 4 (sem o cpcMax) fica com o de omissão.
    expect(configCompleta({ travoes: { orcamentoMax: 100, subidaPct: 30 } }).travoes.cpcMax).toBe(TRAVOES.cpcMax);
  });
});

// A palavra-chave do grupo 22, critério 333, como a Google a devolve (com as outras do grupo).
const palavraVivo = (over: Record<string, unknown> = {}, licitacao = 'MANUAL_CPC') => [
  { campaign: { biddingStrategyType: licitacao }, adGroupCriterion: { criterionId: '333', status: 'ENABLED', negative: false, keyword: { text: 'Transportadoras', matchType: 'BROAD' }, cpcBidMicros: '1200000', effectiveCpcBidMicros: '1200000', ...over } },
  { campaign: { biddingStrategyType: licitacao }, adGroupCriterion: { criterionId: '444', status: 'ENABLED', negative: false, keyword: { text: 'transportadoras', matchType: 'PHRASE' } } },
];

describe('as palavras-chave (fase 4)', () => {
  it('os pedidos: CPC (vazio é o do grupo), correspondência e remover', () => {
    expect(lerPedido({ accao: 'cpc', id: '22~333', euros: '1,5' })).toEqual({ accao: 'cpc', id: '22~333', euros: 1.5 });
    expect(lerPedido({ accao: 'cpc', id: '22~333', euros: '' })).toEqual({ accao: 'cpc', id: '22~333', euros: null });
    expect(typeof lerPedido({ accao: 'cpc', id: '22~333', euros: '0' })).toBe('string');
    expect(lerPedido({ accao: 'cpc', id: '333', euros: '1' })).toBe('Identificador inválido.');
    expect(lerPedido({ accao: 'correspondencia', id: '22~333', correspondencia: 'EXACT' })).toEqual({ accao: 'correspondencia', id: '22~333', correspondencia: 'EXACT' });
    expect(lerPedido({ accao: 'correspondencia', id: '22~333', correspondencia: 'X' })).toBe('Correspondência inválida.');
    expect(lerPedido({ accao: 'remover', tipo: 'palavra', id: '22~333' })).toEqual({ accao: 'remover', tipo: 'palavra', id: '22~333' });
    expect(lerPedido({ accao: 'remover', tipo: 'campanha', id: '22' })).toBe('Tipo inválido.');
  });

  it('o CPC: micros, voltar ao do grupo, o máximo, a subida grande e a licitação automática', () => {
    const p = lerPedido({ accao: 'cpc', id: '22~333', euros: '1,5' }) as Pedido;
    const plano = planear(p, lerVivo(p, palavraVivo()), ctx);
    expect(plano.servico).toBe('adGroupCriteria');
    expect(plano.operacoes).toEqual([{ update: { resourceName: 'customers/1234567890/adGroupCriteria/22~333', cpcBidMicros: '1500000' }, updateMask: 'cpcBidMicros' }]);
    expect(plano.titulo).toBe('Mudar o CPC máximo de transportadoras');
    expect(plano.bloqueios).toEqual([]);
    expect(plano.confirmarTambem).toBeNull();

    const grupo = lerPedido({ accao: 'cpc', id: '22~333', euros: '' }) as Pedido;
    expect(planear(grupo, lerVivo(grupo, palavraVivo()), ctx).operacoes).toEqual([{ update: { resourceName: 'customers/1234567890/adGroupCriteria/22~333' }, updateMask: 'cpcBidMicros' }]);
    // Já usa o do grupo: não há nada a mudar.
    expect(planear(grupo, lerVivo(grupo, palavraVivo({ cpcBidMicros: '0' })), ctx).bloqueios).toEqual(['O CPC máximo já é esse.']);

    const alto = lerPedido({ accao: 'cpc', id: '22~333', euros: '12' }) as Pedido;
    expect(planear(alto, lerVivo(alto, palavraVivo()), ctx).bloqueios[0]).toContain('Acima do CPC máximo');
    const subida = lerPedido({ accao: 'cpc', id: '22~333', euros: '3' }) as Pedido;
    expect(planear(subida, lerVivo(subida, palavraVivo()), ctx).confirmarTambem).toContain('150 %');

    const auto = planear(p, lerVivo(p, palavraVivo({}, 'MAXIMIZE_CONVERSIONS')), ctx);
    expect(auto.bloqueios[0]).toContain('licitação automática');
  });

  it('a correspondência: cria a nova e pausa a de agora, sem duplicar', () => {
    const p = lerPedido({ accao: 'correspondencia', id: '22~333', correspondencia: 'EXACT' }) as Pedido;
    const plano = planear(p, lerVivo(p, palavraVivo()), ctx);
    expect(plano.operacoes).toEqual([
      { create: { adGroup: 'customers/1234567890/adGroups/22', status: 'ENABLED', keyword: { text: 'transportadoras', matchType: 'EXACT' }, cpcBidMicros: '1200000' } },
      { update: { resourceName: 'customers/1234567890/adGroupCriteria/22~333', status: 'PAUSED' }, updateMask: 'status' },
    ]);
    expect(plano.linhas.map((l) => l.campo)).toEqual(['Correspondência', 'Palavra nova', 'Palavra de agora']);
    expect(plano.bloqueios).toEqual([]);

    // Em frase já existe outra igual no grupo; e a de agora já é ampla.
    const frase = lerPedido({ accao: 'correspondencia', id: '22~333', correspondencia: 'PHRASE' }) as Pedido;
    expect(planear(frase, lerVivo(frase, palavraVivo()), ctx).bloqueios[0]).toContain('Já existe "transportadoras"');
    const ampla = lerPedido({ accao: 'correspondencia', id: '22~333', correspondencia: 'BROAD' }) as Pedido;
    expect(planear(ampla, lerVivo(ampla, palavraVivo()), ctx).bloqueios).toContain('A correspondência já é ampla.');

    // Uma palavra em pausa: a nova nasce em pausa, e a de agora não se toca.
    const pausada = planear(p, lerVivo(p, palavraVivo({ status: 'PAUSED' })), ctx);
    expect(pausada.operacoes).toHaveLength(1);
    expect((pausada.operacoes[0] as { create: { status: string } }).create.status).toBe('PAUSED');
  });

  it('remover: pede sempre a segunda confirmação, e não remove o que já não existe', () => {
    const p = lerPedido({ accao: 'remover', tipo: 'palavra', id: '22~333' }) as Pedido;
    const plano = planear(p, lerVivo(p, palavraVivo()), ctx);
    expect(plano.operacoes).toEqual([{ remove: 'customers/1234567890/adGroupCriteria/22~333' }]);
    expect(plano.confirmarTambem).toContain('não se desfaz');
    expect(planear(p, lerVivo(p, []), ctx).bloqueios[0]).toContain('não existe');
    expect(planear(p, lerVivo(p, palavraVivo({ status: 'REMOVED' })), ctx).bloqueios[0]).toContain('removida');
  });

  it('as outras palavras do grupo só entram na chave da correspondência', () => {
    const p = lerPedido({ accao: 'cpc', id: '22~333', euros: '1,5' }) as Pedido;
    const a = palavraVivo();
    // A outra palavra igual foi removida entretanto: para a correspondência, isso muda tudo.
    const b = [a[0], { ...a[1], adGroupCriterion: { ...a[1].adGroupCriterion, status: 'REMOVED' } }];
    expect(chaveDoVivo(lerVivo(p, a))).toBe(chaveDoVivo(lerVivo(p, b)));
    const c = lerPedido({ accao: 'correspondencia', id: '22~333', correspondencia: 'EXACT' }) as Pedido;
    expect(chaveDoVivo(lerVivo(c, a))).not.toBe(chaveDoVivo(lerVivo(c, b)));
  });
});
