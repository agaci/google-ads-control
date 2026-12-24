import { describe, expect, it } from 'vitest';
import { mensagem, pushesDe } from '@/lib/avisos/avisar';
import { CONFIG_AVISOS, configCompleta } from '@/lib/avisos/config';
import { CONFIG_VIGIA } from '@/lib/vigia/regras';

const AGORA = new Date('2026-12-24T14:00:00Z');
const URL_ALERTAS = 'https://ads.yourbox.pt/conversoes';
const alerta = (chave: string, titulo: string, nivel: 'critico' | 'aviso' = 'critico') => ({
  chave,
  nivel,
  titulo,
  texto: 'Texto de ' + chave + '.',
  abertoEm: new Date('2026-12-24T12:00:00Z'),
  fechadoEm: null as Date | null,
});

describe('o email dos alertas', () => {
  it('um alerta: o título no assunto, o texto e o link no corpo', () => {
    const m = mensagem([alerta('conversoes-a-zero', 'Cliques sem conversões em qua 23/12')], [], [], URL_ALERTAS, AGORA)!;
    expect(m.assunto).toBe('[YOURBOX-ADS] Cliques sem conversões em qua 23/12');
    expect(m.texto).toContain('ALERTAS NOVOS\n\nCrítico: Cliques sem conversões em qua 23/12\nTexto de conversoes-a-zero.\n(aberto em 24/12 12:00)');
    expect(m.texto).toContain('Ver: https://ads.yourbox.pt/conversoes');
    expect(m.texto).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('vários: o assunto conta-os', () => {
    const fechado = { ...alerta('csv-erro', 'O ficheiro deu erro'), fechadoEm: new Date('2026-12-24T13:00:00Z') };
    const m = mensagem([alerta('a', 'A'), alerta('b', 'B', 'aviso')], [alerta('c', 'C')], [fechado], URL_ALERTAS, AGORA)!;
    expect(m.assunto).toBe('[YOURBOX-ADS] 2 alertas novos, 1 por resolver, 1 resolvido');
    expect(m.texto).toContain('Aviso: B');
    expect(m.texto).toContain('CONTINUAM POR RESOLVER');
    expect(m.texto).toContain('RESOLVIDOS\n\nCrítico: O ficheiro deu erro (fechou em 24/12 13:00)');
  });

  it('só um resolvido, ou um lembrete', () => {
    expect(mensagem([], [], [{ ...alerta('x', 'X'), fechadoEm: AGORA }], URL_ALERTAS, AGORA)!.assunto).toBe('[YOURBOX-ADS] Resolvido: X');
    expect(mensagem([], [alerta('x', 'X')], [], URL_ALERTAS, AGORA)!.assunto).toBe('[YOURBOX-ADS] Continua: X');
    expect(mensagem([], [], [], URL_ALERTAS, AGORA)).toBeNull();
  });

  it('um push por alerta, com a chave como tag (o resolvido substitui o aviso)', () => {
    const p = pushesDe([alerta('a', 'A')], [], [{ ...alerta('a', 'A'), fechadoEm: AGORA }]);
    expect(p.map((x) => [x.titulo, x.tag, x.url])).toEqual([
      ['A', 'a', '/conversoes'],
      ['Resolvido: A', 'a', '/conversoes'],
    ]);
  });
});

describe('as Definições', () => {
  it('sem nada gravado, ficam as de origem', () => {
    expect(configCompleta(null)).toEqual(CONFIG_AVISOS);
    expect(configCompleta({}).vigia).toEqual(CONFIG_VIGIA);
  });

  it('o que vem do formulário fica dentro dos limites', () => {
    const c = configCompleta({
      ligado: false,
      emails: ['a', 'a', 'b', 3, ''],
      push: 'sim',
      lembrarHoras: 1000,
      vigia: { minCliques: '12,6', quedaTaxa: 2, horasSemCarregamento: 1, horasSemPedidoCsv: 'x', horasSemSync: null },
    });
    expect(c.ligado).toBe(false);
    expect(c.emails).toEqual(['a', 'b']);
    expect(c.push).toBe(true);
    expect(c.lembrarHoras).toBe(168);
    expect(c.vigia).toEqual({ minCliques: 13, quedaTaxa: 0.95, horasSemCarregamento: 24, horasSemPedidoCsv: 30, horasSemSync: 3 });
  });
});
