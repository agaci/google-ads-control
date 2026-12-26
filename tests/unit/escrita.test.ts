import { beforeAll, describe, expect, it } from 'vitest';
import { chaveDoVivo, lerPedido, lerVivo, planear, textoDePalavra, TRAVOES, type Contexto, type Pedido } from '@/lib/escrita/accoes';
import { decidir } from '@/lib/escrita/guarda';
import { configCompleta } from '@/lib/avisos/config';
import { paraCriterio, resumoHorario } from '@/lib/sync/criterios';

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
    expect(lerPedido({ accao: 'remover', tipo: 'anuncio', id: '22~1' })).toBe('Tipo inválido.');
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

describe('as campanhas (fase 4): horário, zonas, a quem mostra, remover', () => {
  // O horário de agora da URGENTE real: segunda a sexta, das 8 às 22.
  const horarioAgora = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((d, i) => ({
    campaign: { name: 'Search - URGENTE' },
    campaignCriterion: { criterionId: String(303288 + i * 10000), bidModifier: 1, adSchedule: { dayOfWeek: d, startHour: 8, startMinute: 'ZERO', endHour: 22, endMinute: 'ZERO' } },
  }));

  it('os pedidos do horário: sempre, intervalos certos, e recusa sobreposições e horas trocadas', () => {
    expect(lerPedido({ accao: 'horario', campanha: '1', sempre: true })).toEqual({ accao: 'horario', campanha: '1', sempre: true, intervalos: [] });
    expect(lerPedido({ accao: 'horario', campanha: '1', intervalos: [{ dia: 'TUESDAY', de: 9, ate: 18 }, { dia: 'MONDAY', de: 8, ate: 24 }] })).toEqual({
      accao: 'horario',
      campanha: '1',
      sempre: false,
      intervalos: [
        { dia: 'MONDAY', de: 8, ate: 24 },
        { dia: 'TUESDAY', de: 9, ate: 18 },
      ],
    });
    expect(lerPedido({ accao: 'horario', campanha: '1', intervalos: [{ dia: 'MONDAY', de: 18, ate: 9 }] })).toContain('Horário inválido');
    expect(lerPedido({ accao: 'horario', campanha: '1', intervalos: [{ dia: 'MONDAY', de: 8, ate: 12 }, { dia: 'MONDAY', de: 11, ate: 14 }] })).toContain('sobrepõem');
    expect(lerPedido({ accao: 'horario', campanha: '1', intervalos: [{ dia: 'FUNDAY', de: 8, ate: 12 }] })).toContain('Horário inválido');
  });

  it('o horário: só tira e junta o que muda, e "sempre" tira tudo', () => {
    const p = lerPedido({
      accao: 'horario',
      campanha: '20973045281',
      intervalos: [...['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((dia) => ({ dia, de: 8, ate: 22 })), { dia: 'SATURDAY', de: 10, ate: 14 }],
    }) as Pedido;
    const plano = planear(p, lerVivo(p, horarioAgora), ctx);
    expect(plano.servico).toBe('campaignCriteria');
    expect(plano.operacoes).toEqual([
      { create: { campaign: 'customers/1234567890/campaigns/20973045281', adSchedule: { dayOfWeek: 'SATURDAY', startHour: 10, startMinute: 'ZERO', endHour: 14, endMinute: 'ZERO' } } },
    ]);
    expect(plano.linhas).toEqual([{ campo: 'Sábado', antes: 'desligado', depois: '10:00–14:00' }]);

    const sempre = lerPedido({ accao: 'horario', campanha: '20973045281', sempre: true }) as Pedido;
    const ps = planear(sempre, lerVivo(sempre, horarioAgora), ctx);
    expect(ps.operacoes).toHaveLength(5);
    expect(ps.operacoes[0]).toEqual({ remove: 'customers/1234567890/campaignCriteria/20973045281~303288' });
    expect(ps.linhas[0]).toEqual({ campo: 'Segunda', antes: '08:00–22:00', depois: 'todo o dia' });

    const igual = lerPedido({ accao: 'horario', campanha: '20973045281', intervalos: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((dia) => ({ dia, de: 8, ate: 22 })) }) as Pedido;
    expect(planear(igual, lerVivo(igual, horarioAgora), ctx).bloqueios).toEqual(['O horário já é esse.']);
    const nenhum = lerPedido({ accao: 'horario', campanha: '1', intervalos: [] }) as Pedido;
    expect(planear(nenhum, lerVivo(nenhum, horarioAgora), ctx).bloqueios[0]).toContain('pause-a');
  });

  it('as zonas: a diferença, as excluídas, e nunca sem nenhuma', () => {
    const vivo = [
      { campaign: { name: 'Search - URGENTE' }, campaignCriterion: { criterionId: '20874', negative: false, location: { geoTargetConstant: 'geoTargetConstants/20874' } } },
      { campaign: { name: 'Search - URGENTE' }, campaignCriterion: { criterionId: '20876', negative: false, location: { geoTargetConstant: 'geoTargetConstants/20876' } } },
    ];
    const nomesGeo = new Map([
      ['20874', { nome: 'Lisbon', tipo: 'Region' }],
      ['20876', { nome: 'Porto District', tipo: 'Region' }],
      ['20866', { nome: 'Braga', tipo: 'Region' }],
      ['1011727', { nome: 'Sintra', tipo: 'City' }],
    ]);
    const p = lerPedido({ accao: 'zonas', campanha: '7', incluir: ['20874', '20866'], excluir: ['1011727'] }) as Pedido;
    const plano = planear(p, lerVivo(p, vivo), { ...ctx, nomesGeo });
    expect(plano.operacoes).toEqual([
      { remove: 'customers/1234567890/campaignCriteria/7~20876' },
      { create: { campaign: 'customers/1234567890/campaigns/7', location: { geoTargetConstant: 'geoTargetConstants/20866' } } },
      { create: { campaign: 'customers/1234567890/campaigns/7', negative: true, location: { geoTargetConstant: 'geoTargetConstants/1011727' } } },
    ]);
    expect(plano.linhas[0]).toEqual({ campo: 'Mostra em', antes: 'Lisbon (distrito), Porto District (distrito)', depois: 'Braga (distrito), Lisbon (distrito)' });
    expect(plano.linhas[1]).toEqual({ campo: 'Exclui', antes: '—', depois: 'Sintra (cidade)' });

    const vazio = lerPedido({ accao: 'zonas', campanha: '7', incluir: [], excluir: [] }) as Pedido;
    expect(planear(vazio, lerVivo(vazio, vivo), ctx).bloqueios[0]).toContain('mundo inteiro');
    expect(lerPedido({ accao: 'zonas', campanha: '7', incluir: ['20874'], excluir: ['20874'] })).toContain('incluídas e nas excluídas');
    expect(lerPedido({ accao: 'zonas', campanha: '7', incluir: ['x'], excluir: [] })).toBe('Zonas inválidas.');
  });

  it('a quem mostra: a máscara certa, e o aviso do interesse', () => {
    const p = lerPedido({ accao: 'presenca', campanha: '7', presenca: 'PRESENCE_OR_INTEREST' }) as Pedido;
    const plano = planear(p, lerVivo(p, [{ campaign: { name: 'X', geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE' } } }]), ctx);
    expect(plano.operacoes).toEqual([
      { update: { resourceName: 'customers/1234567890/campaigns/7', geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE_OR_INTEREST' } }, updateMask: 'geoTargetTypeSetting.positiveGeoTargetType' },
    ]);
    expect(plano.avisos[0]).toContain('dinheiro perdido');
    const ja = lerPedido({ accao: 'presenca', campanha: '7', presenca: 'PRESENCE' }) as Pedido;
    expect(planear(ja, lerVivo(ja, [{ campaign: { name: 'X', geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE' } } }]), ctx).bloqueios).toEqual(['Já é assim.']);
  });

  it('remover uma campanha ou um grupo: o serviço certo e a segunda confirmação', () => {
    const c = lerPedido({ accao: 'remover', tipo: 'campanha', id: '7' }) as Pedido;
    const pc = planear(c, lerVivo(c, [{ campaign: { name: 'Dia do Pai', status: 'PAUSED' } }]), ctx);
    expect(pc.servico).toBe('campaigns');
    expect(pc.operacoes).toEqual([{ remove: 'customers/1234567890/campaigns/7' }]);
    expect(pc.titulo).toBe('Remover campanha «Dia do Pai»');
    expect(pc.confirmarTambem).toContain('não se desfaz');
    const g = lerPedido({ accao: 'remover', tipo: 'grupo', id: '22' }) as Pedido;
    const pg = planear(g, lerVivo(g, [{ adGroup: { name: 'Preços', status: 'ENABLED' } }]), ctx);
    expect(pg.servico).toBe('adGroups');
    expect(pg.operacoes).toEqual([{ remove: 'customers/1234567890/adGroups/22' }]);
    expect(planear(g, lerVivo(g, [{ adGroup: { name: 'Preços', status: 'REMOVED' } }]), ctx).bloqueios).toEqual(['Já está removido.']);
    expect(lerPedido({ accao: 'remover', tipo: 'campanha', id: '1~2' })).toBe('Identificador inválido.');
  });

  it('a sincronização dos critérios e o horário em curto', () => {
    const agora = new Date('2026-12-26T12:00:00Z');
    expect(paraCriterio({ campaign: { id: '7' }, campaignCriterion: { criterionId: '20874', type: 'LOCATION', negative: false, location: { geoTargetConstant: 'geoTargetConstants/20874' } } }, agora)).toMatchObject({
      _id: '7~20874',
      tipo: 'zona',
      geo: '20874',
      negativa: false,
    });
    expect(paraCriterio({ campaign: { id: '7' }, campaignCriterion: { criterionId: '303288', type: 'AD_SCHEDULE', adSchedule: { dayOfWeek: 'MONDAY', startHour: 8, startMinute: 'ZERO', endHour: 22, endMinute: 'ZERO' } } }, agora)).toMatchObject({
      tipo: 'horario',
      dia: 'MONDAY',
      de: 8,
      ate: 22,
    });
    const semana = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((dia) => ({ dia: dia as 'MONDAY', de: 8, ate: 22 }));
    expect(resumoHorario(semana)).toBe('Seg–Sex 08:00–22:00');
    expect(resumoHorario([...semana, { dia: 'SATURDAY', de: 10, ate: 14 }])).toBe('Seg–Sex 08:00–22:00; Sáb 10:00–14:00');
    expect(resumoHorario([])).toBe('sempre');
  });
});

describe('fase 4: um anúncio novo', () => {
  const base = {
    accao: 'anuncio',
    grupo: '111',
    campanha: '10',
    titulos: ['Estafetas em Lisboa', 'Entregas urgentes', 'Peça já o seu orçamento'],
    descricoes: ['Recolha e entrega no mesmo dia, em Lisboa e no Porto.', 'Preço fechado antes de confirmar.'],
    url: 'https://www.yourbox.pt/',
    caminho1: 'estafetas',
    caminho2: '',
  };
  const ctxGrupo: Contexto = { ...ctx, nomeGrupo: 'Envio urgente' };

  it('valida os textos com os limites da Google', () => {
    expect(lerPedido(base)).toMatchObject({ accao: 'anuncio', titulos: base.titulos, url: 'https://www.yourbox.pt/' });
    expect(lerPedido({ ...base, titulos: ['Só um', 'Dois'] })).toContain('3 a 15 títulos');
    expect(lerPedido({ ...base, titulos: [...base.titulos, 'Um título comprido demais para caber'] })).toContain('Passa dos 30 caracteres');
    expect(lerPedido({ ...base, titulos: [...base.titulos, 'Entregas Urgentes'] })).toContain('repetidos');
    expect(lerPedido({ ...base, titulos: [...base.titulos, 'Rápido!'] })).toContain('exclamação');
    expect(lerPedido({ ...base, descricoes: ['Só uma.'] })).toContain('2 a 4 descrições');
    expect(lerPedido({ ...base, url: 'yourbox.pt' })).toContain('URL completo');
    expect(lerPedido({ ...base, caminho1: 'com espaço' })).toContain('sem espaços');
    expect(lerPedido({ ...base, caminho1: '', caminho2: 'x' })).toContain('precisa do primeiro');
    expect(lerPedido({ ...base, titulos: [...base.titulos, 'Entregas 🚚'] })).toContain('emojis');
  });

  it('cria o anúncio activo; trava com 3 activos ou os mesmos títulos', () => {
    const p = lerPedido(base) as Pedido;
    const vivo = (n: number, titulos = ['Outro']) =>
      lerVivo(
        p,
        [...Array(n)].map((_, i) => ({
          adGroup: { name: 'Envio urgente', status: 'ENABLED' },
          adGroupAd: { status: 'ENABLED', ad: { id: String(i + 1), type: 'RESPONSIVE_SEARCH_AD', finalUrls: ['https://www.yourbox.pt/'], responsiveSearchAd: { headlines: titulos.map((text) => ({ text })) } } },
        })),
      );
    const plano = planear(p, vivo(1), ctxGrupo);
    expect(plano.bloqueios).toEqual([]);
    expect(plano.servico).toBe('adGroupAds');
    expect(plano.titulo).toBe('Novo anúncio no grupo «Envio urgente»');
    expect(plano.operacoes[0]).toMatchObject({
      create: {
        adGroup: 'customers/1234567890/adGroups/111',
        status: 'ENABLED',
        ad: { finalUrls: ['https://www.yourbox.pt/'], responsiveSearchAd: { headlines: [{ text: 'Estafetas em Lisboa' }, { text: 'Entregas urgentes' }, { text: 'Peça já o seu orçamento' }], path1: 'estafetas' } },
      },
    });
    expect((plano.operacoes[0] as { create: { ad: { responsiveSearchAd: Record<string, unknown> } } }).create.ad.responsiveSearchAd.path2).toBeUndefined();
    expect(plano.avisos.join(' ')).toContain('menos de 8 títulos');
    expect(planear(p, vivo(3), ctxGrupo).bloqueios[0]).toContain('máximo da Google é 3');
    expect(planear(p, vivo(1, ['entregas urgentes', 'Estafetas em Lisboa', 'Peça já o seu orçamento']), ctxGrupo).bloqueios[0]).toContain('mesmos títulos');
    // Um domínio diferente do dos outros anúncios do grupo é um aviso.
    expect(planear(lerPedido({ ...base, url: 'https://exemplo.pt/' }) as Pedido, vivo(1), ctxGrupo).avisos.join(' ')).toContain('não é o dos outros anúncios');
  });
});
