import { describe, expect, it } from 'vitest';
import { CONFIG_PILOTO, configPilotoCompleta, textoObjectivo, type ConfigPiloto } from '@/lib/piloto/config';
import { avaliar, descrever, orcamentoActivo, projeccaoMes, quedaDeLeads, semNulos, type PropostaIA, type Situacao } from '@/lib/piloto/regras';
import { lerResposta } from '@/lib/piloto/ia';
import { emailDoRelatorio } from '@/lib/piloto/mensagem';
import { eAltura } from '@/lib/piloto/piloto';
import { mesmoPedido, type DocRelatorio } from '@/lib/piloto/relatorios';
import { ObjectId } from 'mongodb';

const PALAVRA = '111~901';
const OUTRA = '111~902';

function situacao(extra: Partial<Situacao> = {}): Situacao {
  return {
    campanhas: new Map([
      ['10', { nome: 'URGENTE', estado: 'ENABLED', orcamentoDia: 50, orcamento: 'customers/1/campaignBudgets/1' }],
      ['20', { nome: 'EMPRESAS', estado: 'PAUSED', orcamentoDia: 20, orcamento: 'customers/1/campaignBudgets/2' }],
    ]),
    grupos: new Map([['111', { campanha: '10', estado: 'ENABLED', nome: 'Envio urgente' }]]),
    palavras: new Map([
      [PALAVRA, { campanha: '10', grupo: '111', estado: 'ENABLED', cpcEfectivo: 1, texto: 'estafeta lisboa', correspondencia: 'PHRASE' }],
      [OUTRA, { campanha: '10', grupo: '111', estado: 'ENABLED', cpcEfectivo: 2, texto: 'transporte urgente', correspondencia: 'EXACT' }],
    ]),
    anuncios: new Set(['111~5']),
    gastoMes: 1000,
    diasRestantes: 10,
    conversoesAEntrar: true,
    quedaLeads: null,
    aplicadasHoje: 0,
    ...extra,
  };
}

const cfg = (extra: Partial<ConfigPiloto> = {}): ConfigPiloto => ({ ...CONFIG_PILOTO, modo: 'sozinho', tectoMensal: 2000, ...extra });
const prop = (pedido: Record<string, unknown>): PropostaIA => ({ pedido, porque: 'gasta sem clientes', esperado: 'menos custo', prioridade: 'alta' });
const pausar = (id = PALAVRA) => prop({ accao: 'estado', tipo: 'palavra', id, estado: 'PAUSED', campanha: null, euros: null });

describe('as Definições do piloto', () => {
  it('completa e prende aos limites', () => {
    expect(configPilotoCompleta(null)).toEqual(CONFIG_PILOTO);
    const c = configPilotoCompleta({ modo: 'sozinho', objectivo: 'clientes', tectoMensal: '3000', maxMudancaPct: 500, hora: -3, notas: 'x'.repeat(3000) });
    expect(c).toMatchObject({ modo: 'sozinho', objectivo: 'clientes', tectoMensal: 3000, maxMudancaPct: 100, hora: 0 });
    expect(c.notas).toHaveLength(2000);
    expect(configPilotoCompleta({ modo: 'louco' }).modo).toBe('desligado');
    expect(textoObjectivo({ ...CONFIG_PILOTO, objectivo: 'clientes', clientesMes: 30, custoMaxCliente: 80, tectoMensal: 2500 })).toContain('30 clientes novos');
  });
});

describe('o tecto e as leads', () => {
  it('conta cada orçamento partilhado uma vez, só nas campanhas activas', () => {
    const s = situacao();
    s.campanhas.set('30', { nome: 'X', estado: 'ENABLED', orcamentoDia: 50, orcamento: 'customers/1/campaignBudgets/1' });
    expect(orcamentoActivo(s.campanhas)).toBe(50);
    expect(projeccaoMes(s)).toBe(1500);
  });

  it('só diz que as leads caíram com dados que cheguem', () => {
    expect(quedaDeLeads(3, 20)).toContain('de 20 para 3');
    expect(quedaDeLeads(15, 20)).toBeNull();
    expect(quedaDeLeads(0, 5)).toBeNull();
  });
});

describe('as regras das propostas', () => {
  it('no modo sozinho aplica o que está nos limites e o resto pede aprovação', () => {
    const r = avaliar(
      [
        pausar(),
        prop({ accao: 'negativa', texto: 'emprego', correspondencia: 'PHRASE', nivel: 'campanha', campanha: '10', grupo: null }),
        prop({ accao: 'orcamento', campanha: '10', euros: 55 }),
        prop({ accao: 'orcamento', campanha: '20', euros: 30 }),
        prop({ accao: 'horario', campanha: '10', sempre: true, intervalos: null }),
        prop({ accao: 'palavra', texto: 'estafeta porto', correspondencia: 'BROAD', grupo: '111', campanha: '10' }),
      ],
      situacao(),
      cfg(),
    );
    expect(r.map((x) => x.decisao)).toEqual(['aplicar', 'aplicar', 'aplicar', 'aprovar', 'aprovar', 'aprovar']);
    expect(r[3].motivo).toContain('mais de 20 %');
    expect(r[4].motivo).toContain('pede sempre aprovação');
    expect(r[5].motivo).toContain('ampla');
  });

  it('nos modos sombra e aprovação não aplica nada', () => {
    expect(avaliar([pausar()], situacao(), cfg({ modo: 'sombra' }))[0].decisao).toBe('sombra');
    expect(avaliar([pausar()], situacao(), cfg({ modo: 'aprovacao' }))[0].decisao).toBe('aprovar');
    // O modo da volta pode ser outro (Correr agora com o piloto desligado: sombra).
    expect(avaliar([pausar()], situacao(), cfg({ modo: 'desligado' }), 'sombra')[0].decisao).toBe('sombra');
  });

  it('recusa o que não existe, o que se repete e o que o piloto não faz', () => {
    const r = avaliar(
      [
        pausar('111~999'),
        pausar(),
        pausar(),
        prop({ accao: 'remover', tipo: 'campanha', id: '10' }),
        prop({ accao: 'presenca', campanha: '10', presenca: 'PRESENCE_OR_INTEREST' }),
        prop({ accao: 'estado', tipo: 'campanha', id: '1 OR 1', estado: 'PAUSED' }),
        prop({ accao: 'palavra', texto: 'x', correspondencia: 'EXACT', grupo: '111', campanha: '20' }),
      ],
      situacao(),
      cfg(),
    );
    expect(r.map((x) => x.decisao)).toEqual(['recusada', 'aplicar', 'recusada', 'recusada', 'recusada', 'recusada', 'recusada']);
    expect(r[0].motivo).toContain('não existe');
    expect(r[2].motivo).toContain('Repete');
    expect(r[3].motivo).toContain('à mão');
    expect(r[5].motivo).toBe('Identificador inválido.');
    expect(r[6].motivo).toContain('não existe nessa campanha');
  });

  it('nunca passa o tecto do mês, contando com as propostas anteriores', () => {
    // Projecção de agora: 1000 + 50 × 10 = 1500. Tecto 2000.
    const r = avaliar(
      [
        prop({ accao: 'orcamento', campanha: '10', euros: 60 }), // 1600
        prop({ accao: 'estado', tipo: 'campanha', id: '20', estado: 'ENABLED' }), // +200 → 1800
        prop({ accao: 'orcamento', campanha: '20', euros: 24 }), // +40 → 1840
      ],
      situacao(),
      cfg({ tectoMensal: 1700, maxMudancaPct: 100 }),
    );
    expect(r[0].decisao).toBe('aplicar');
    expect(r[1].decisao).toBe('recusada');
    expect(r[1].motivo).toContain('acima do tecto');
    // A campanha 20 continua em pausa (a anterior foi recusada): o orçamento dela não conta.
    expect(r[2].decisao).toBe('aplicar');
  });

  it('com as conversões a falhar não sobe CPC nem gasto, mas deixa pausar e baixar', () => {
    const s = situacao({ conversoesAEntrar: false });
    const r = avaliar(
      [prop({ accao: 'cpc', id: PALAVRA, euros: 1.1 }), prop({ accao: 'orcamento', campanha: '10', euros: 55 }), prop({ accao: 'orcamento', campanha: '10', euros: 45 }), pausar(OUTRA)],
      s,
      cfg(),
    );
    expect(r.map((x) => x.decisao)).toEqual(['recusada', 'recusada', 'recusada', 'aplicar']);
    expect(r[0].motivo).toContain('conversões não estão a entrar');
    // A terceira repete a segunda (o mesmo orçamento), mesmo descendo.
    expect(r[2].motivo).toContain('Repete');
  });

  it('com as leads a cair, nada se aplica sozinho; e respeita o máximo por dia', () => {
    const queda = avaliar([pausar()], situacao({ quedaLeads: 'as leads caíram de 20 para 3' }), cfg());
    expect(queda[0]).toMatchObject({ decisao: 'aprovar' });
    expect(queda[0].motivo).toContain('caíram');
    const max = avaliar([pausar(), pausar(OUTRA)], situacao({ aplicadasHoje: 4 }), cfg({ maxAlteracoesDia: 5 }));
    expect(max.map((x) => x.decisao)).toEqual(['aplicar', 'aprovar']);
  });

  it('o CPC sozinho só em passos pequenos', () => {
    const r = avaliar([prop({ accao: 'cpc', id: PALAVRA, euros: 1.15 }), prop({ accao: 'cpc', id: OUTRA, euros: 3 })], situacao(), cfg());
    expect(r.map((x) => x.decisao)).toEqual(['aplicar', 'aprovar']);
  });

  it('descreve cada proposta com os nomes', () => {
    const s = situacao();
    const [a, b] = avaliar([pausar(), prop({ accao: 'orcamento', campanha: '10', euros: 55 })], s, cfg());
    expect(descrever(a.pedido, a.bruto, s)).toBe('Pausar a palavra-chave "estafeta lisboa" (URGENTE)');
    expect(descrever(b.pedido, b.bruto, s)).toMatch(/^Orçamento de URGENTE: 50,00 € → 55,00 € por dia$/);
    expect(semNulos({ a: 1, b: null, c: undefined, d: '', euros: 0, excluir: [], sempre: false })).toEqual({ a: 1, excluir: [], sempre: false });
  });
});

describe('os anúncios do piloto', () => {
  const anuncio = prop({
    accao: 'anuncio',
    grupo: '111',
    campanha: '10',
    titulos: ['Estafetas em Lisboa', 'Entregas urgentes', 'Peça o seu orçamento'],
    descricoes: ['Recolha e entrega no mesmo dia.', 'Preço fechado antes de confirmar.'],
    url: 'https://www.yourbox.pt/',
    caminho1: null,
    caminho2: null,
  });
  it('pedem sempre aprovação, um por grupo', () => {
    const r = avaliar([anuncio, anuncio], situacao(), cfg());
    expect(r.map((x) => x.decisao)).toEqual(['aprovar', 'recusada']);
    expect(r[0].motivo).toBe('Um anúncio novo pede sempre aprovação.');
    expect(descrever(r[0].pedido, r[0].bruto, situacao())).toBe('Novo anúncio no grupo Envio urgente (URGENTE): Estafetas em Lisboa | Entregas urgentes | Peça o seu orçamento');
  });
  it('a pessoa pode editar os textos antes de aplicar: conta como a mesma proposta', () => {
    const p = avaliar([anuncio], situacao(), cfg())[0].pedido!;
    expect(mesmoPedido(p, { ...(p as Extract<typeof p, { accao: 'anuncio' }>), titulos: ['A', 'B', 'C'] })).toBe(true);
    expect(mesmoPedido(p, { ...(p as Extract<typeof p, { accao: 'anuncio' }>), grupo: '222' })).toBe(false);
    const pausa = avaliar([pausar()], situacao(), cfg())[0].pedido!;
    expect(mesmoPedido(pausa, { accao: 'estado', tipo: 'palavra', id: PALAVRA, estado: 'ENABLED' })).toBe(false);
  });
});

describe('os campos vazios da IA', () => {
  // Como a IA os manda: todos os campos, os que não usa vazios.
  const vazio = { tipo: '', id: '', estado: '', campanha: '', grupo: '', euros: 0, texto: '', correspondencia: '', nivel: '', sempre: false, intervalos: [], incluir: [], excluir: [], presenca: '', titulos: [], descricoes: [], url: '', caminho1: '', caminho2: '' };
  it('dão os pedidos certos', () => {
    const r = avaliar(
      [
        prop({ ...vazio, accao: 'estado', tipo: 'palavra', id: PALAVRA, estado: 'PAUSED' }),
        prop({ ...vazio, accao: 'cpc', id: OUTRA, euros: 0 }),
        prop({ ...vazio, accao: 'negativa', texto: 'emprego', correspondencia: 'PHRASE', nivel: 'campanha', campanha: '10' }),
        prop({ ...vazio, accao: 'zonas', campanha: '10', incluir: ['20874'] }),
        prop({ ...vazio, accao: 'horario', campanha: '10', sempre: true }),
      ],
      situacao(),
      cfg(),
    );
    expect(r.map((x) => x.pedido)).toEqual([
      { accao: 'estado', tipo: 'palavra', id: PALAVRA, estado: 'PAUSED' },
      { accao: 'cpc', id: OUTRA, euros: null },
      { accao: 'negativa', texto: 'emprego', correspondencia: 'PHRASE', nivel: 'campanha', campanha: '10' },
      { accao: 'zonas', campanha: '10', incluir: ['20874'], excluir: [] },
      { accao: 'horario', campanha: '10', sempre: true, intervalos: [] },
    ]);
  });
});

describe('a resposta da IA', () => {
  it('aceita a forma certa e recusa o resto', () => {
    expect(lerResposta({ resumo: 'r', situacao: 's', propostas: [{ pedido: { accao: 'estado' }, porque: 'p', esperado: 'e', prioridade: 'x' }], vigiar: ['v', 3] })).toEqual({
      resumo: 'r',
      situacao: 's',
      propostas: [{ pedido: { accao: 'estado' }, porque: 'p', esperado: 'e', prioridade: 'media' }],
      vigiar: ['v'],
    });
    expect(lerResposta({ resumo: 'r' })).toBeNull();
    expect(lerResposta({ resumo: 'r', situacao: 's', propostas: [{ pedido: null }], vigiar: [] })).toBeNull();
  });
});

describe('a hora do piloto', () => {
  const c = { ...CONFIG_PILOTO, modo: 'sombra' as const, hora: 7 };
  // 26/12/2026 às 08:30 em Lisboa (inverno: UTC+0).
  const agora = new Date('2026-12-26T08:30:00Z');
  it('corre uma vez por dia, depois da hora; e sempre que se pede', () => {
    expect(eAltura(c, undefined, agora)).toBe(true);
    expect(eAltura(c, '2026-12-26', agora)).toBe(false);
    expect(eAltura(c, '2026-12-25', new Date('2026-12-26T06:59:00Z'))).toBe(false);
    expect(eAltura({ ...c, modo: 'desligado' }, undefined, agora)).toBe(false);
    expect(eAltura({ ...c, modo: 'desligado', pedidoEm: agora }, '2026-12-26', agora)).toBe(true);
  });
});

describe('o email do relatório', () => {
  it('diz o que fez, o que espera, o que se recusou, e porquê', () => {
    const r: DocRelatorio = {
      _id: new ObjectId(),
      em: new Date('2026-12-26T07:05:00Z'),
      dia: '2026-12-26',
      modo: 'sozinho',
      objectivo: 'a maior margem possível',
      conta: '5058852141',
      teste: true,
      pedidoPor: null,
      resumo: 'Dia calmo.',
      situacao: 'Tudo bem.',
      vigiar: ['a palavra x'],
      propostas: [
        { pedido: null, bruto: {}, porque: 'gasta 40 € sem clientes', esperado: 'poupa 40 €', prioridade: 'alta', decisao: 'aplicar', motivo: null, titulo: 'Pausar a palavra-chave y', estado: 'aplicada' },
        { pedido: null, bruto: {}, porque: 'p', esperado: '', prioridade: 'media', decisao: 'aprovar', motivo: 'pede aprovação', titulo: 'Horário de URGENTE: sempre', estado: 'por aprovar' },
        { pedido: null, bruto: {}, porque: 'p', esperado: '', prioridade: 'baixa', decisao: 'recusada', motivo: 'acima do tecto', titulo: 'Orçamento', estado: 'recusada' },
      ],
      numeros: { gastoMes: 1000, projeccao: 1500, tecto: 2000, leads7: 20, leadsAntes7: 18, conversoesAEntrar: true },
      ia: { modelo: 'claude-opus-5-5', entrada: 1, saida: 1, custoUsd: 0.1, ms: 1 },
    };
    const e = emailDoRelatorio(r, 'https://ads.yourbox.pt/piloto');
    expect(e.assunto).toBe('[YOURBOX-ADS] Piloto 26/12/2026: 1 aplicadas, 1 por aprovar [CONTA DE TESTE]');
    expect(e.texto).toContain('O QUE O PILOTO FEZ\n  1. Pausar a palavra-chave y\n     Porquê: gasta 40 € sem clientes');
    expect(e.texto).toContain('Nota: pede aprovação');
    expect(e.texto).toContain('Nota: acima do tecto');
    expect(e.texto).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  });
});
