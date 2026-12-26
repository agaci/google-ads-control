// As Definições do piloto (a IA que lê os resultados e propõe ou faz as alterações; docs/piloto.md). Puro, sem BD:
// também o usa o formulário das Definições (browser).
//
// Os modos, por esta ordem (decisão do Helder, docs/plano-piloto.md):
//   desligado  não corre
//   sombra     analisa e decide, não aplica nada: o relatório diz o que teria feito e porquê
//   aprovacao  propõe; cada proposta aplica-se com um clique, por uma pessoa
//   sozinho    aplica sozinho o que estiver dentro dos limites; o resto fica à espera de aprovação
// O modo sozinho só se escolhe depois de DIAS_ANTES_DE_SOZINHO dias de relatórios em sombra ou aprovação.

export type ModoPiloto = 'desligado' | 'sombra' | 'aprovacao' | 'sozinho';
export type ObjectivoPiloto = 'margem' | 'clientes';

export type ConfigPiloto = {
  modo: ModoPiloto;
  /** margem: a maior margem possível sem passar o tecto; clientes: N clientes novos por mês a no máximo Y € cada. */
  objectivo: ObjectivoPiloto;
  /** O tecto do gasto por mês, em euros (nunca se passa, nos dois objectivos). */
  tectoMensal: number;
  clientesMes: number;
  custoMaxCliente: number;
  /** No modo sozinho: quantas alterações aplica num dia, no máximo (as outras ficam para aprovar). */
  maxAlteracoesDia: number;
  /** No modo sozinho: a maior mudança de um orçamento ou de um CPC num dia, em percentagem (para cima ou para baixo). */
  maxMudancaPct: number;
  /** A hora de Lisboa a que corre, uma vez por dia. */
  hora: number;
  /** O que a IA deve saber e que não está nos números (épocas, serviços a promover, zonas a evitar…). */
  notas: string;
};

export const MODOS: { valor: ModoPiloto; nome: string; texto: string }[] = [
  { valor: 'desligado', nome: 'Desligado', texto: 'Não corre.' },
  { valor: 'sombra', nome: 'Sombra', texto: 'Analisa e decide todos os dias, mas não aplica nada. O relatório diz o que teria feito e porquê.' },
  { valor: 'aprovacao', nome: 'Aprovação', texto: 'Propõe todos os dias; cada proposta aplica-se com um clique.' },
  { valor: 'sozinho', nome: 'Sozinho, dentro dos limites', texto: 'Aplica sozinho o que estiver dentro dos limites; o resto fica para aprovar. Manda sempre o relatório.' },
];

export const NOME_MODO: Record<ModoPiloto, string> = Object.fromEntries(MODOS.map((m) => [m.valor, m.nome])) as Record<ModoPiloto, string>;

export const DIAS_ANTES_DE_SOZINHO = 14;

export const CONFIG_PILOTO: ConfigPiloto = {
  modo: 'desligado',
  objectivo: 'margem',
  tectoMensal: 2500,
  clientesMes: 30,
  custoMaxCliente: 80,
  maxAlteracoesDia: 5,
  maxMudancaPct: 20,
  hora: 7,
  notas: '',
};

export const LIMITES_PILOTO = {
  tectoMensal: [50, 50_000],
  clientesMes: [1, 10_000],
  custoMaxCliente: [1, 5_000],
  maxAlteracoesDia: [0, 30],
  maxMudancaPct: [5, 100],
  hora: [0, 23],
} as const satisfies Partial<Record<keyof ConfigPiloto, readonly [number, number]>>;

function numero(v: unknown, [min, max]: readonly [number, number], omissao: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : omissao;
}

/** Uma configuração completa e dentro dos limites, a partir do que estiver gravado (ou vier do formulário). */
export function configPilotoCompleta(d: unknown): ConfigPiloto {
  const o = (d ?? {}) as Partial<Record<keyof ConfigPiloto, unknown>>;
  const n = (k: keyof typeof LIMITES_PILOTO) => numero(o[k], LIMITES_PILOTO[k], CONFIG_PILOTO[k]);
  return {
    modo: MODOS.some((m) => m.valor === o.modo) ? (o.modo as ModoPiloto) : CONFIG_PILOTO.modo,
    objectivo: o.objectivo === 'clientes' ? 'clientes' : 'margem',
    tectoMensal: n('tectoMensal'),
    clientesMes: n('clientesMes'),
    custoMaxCliente: n('custoMaxCliente'),
    maxAlteracoesDia: n('maxAlteracoesDia'),
    maxMudancaPct: n('maxMudancaPct'),
    hora: n('hora'),
    notas: typeof o.notas === 'string' ? o.notas.replace(/\r/g, '').slice(0, 2000) : '',
  };
}

/** O objectivo em texto, para o ecrã, o relatório e a IA. */
export function textoObjectivo(c: ConfigPiloto): string {
  return c.objectivo === 'margem'
    ? 'a maior margem possível, sem passar ' + c.tectoMensal + ' € de gasto por mês'
    : c.clientesMes + ' clientes novos por mês, a no máximo ' + c.custoMaxCliente + ' € cada, sem passar ' + c.tectoMensal + ' € de gasto por mês';
}
