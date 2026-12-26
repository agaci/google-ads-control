// As regras do piloto: o que se faz com cada proposta da IA. Puro, sem BD nem rede (testes em tests/unit/piloto.test.ts).
//
// Cada proposta passa por isto, por ordem, antes de chegar à escrita (que tem os seus próprios travões, em
// lib/escrita/accoes.ts, e a pré-visualização da Google):
//   1. é uma alteração que a app sabe fazer (lerPedido) e que o piloto pode propor;
//   2. o que muda existe na conta (pelos dados de hoje) e não se repete no mesmo relatório;
//   3. não passa o tecto do mês, contando com as propostas anteriores do mesmo relatório;
//   4. com as conversões a falhar, não sobe o CPC nem o orçamento (CLAUDE.md: não mexer na licitação sem conversões);
//   5. o modo decide: sombra (só regista), aprovação (espera um clique), sozinho (aplica o que estiver nos limites).

import { lerPedido, type Pedido } from '../escrita/accoes';
import { resumoHorario } from '../sync/criterios';
import type { ConfigPiloto, ModoPiloto } from './config';

export type Prioridade = 'alta' | 'media' | 'baixa';

/** A proposta como vem da IA: o pedido (com os campos que não usa a null), o porquê e o que se espera. */
export type PropostaIA = { pedido: Record<string, unknown>; porque: string; esperado: string; prioridade: Prioridade };

/**
 * sombra: fica só no relatório (modo sombra); aprovar: espera uma pessoa; aplicar: o piloto aplica-a (modo sozinho);
 * recusada: os travões do piloto não a deixam seguir.
 */
export type Decisao = 'sombra' | 'aprovar' | 'aplicar' | 'recusada';

export type Avaliacao = {
  pedido: Pedido | null;
  bruto: Record<string, unknown>;
  porque: string;
  esperado: string;
  prioridade: Prioridade;
  decisao: Decisao;
  /** Porque ficou recusada, ou porque não se aplica sozinha. */
  motivo: string | null;
};

export type CampanhaSituacao = { nome: string; estado: string; orcamentoDia: number; orcamento: string };

/** O que as regras precisam de saber da conta, tirado dos mesmos dados que vão para a IA. */
export type Situacao = {
  campanhas: Map<string, CampanhaSituacao>;
  grupos: Map<string, { campanha: string; estado: string; nome: string }>;
  palavras: Map<string, { campanha: string; grupo: string; estado: string; cpcEfectivo: number; texto: string; correspondencia: string }>;
  anuncios: Set<string>;
  /** O que já se gastou este mês, e quantos dias faltam (contando com hoje). */
  gastoMes: number;
  diasRestantes: number;
  /** Falso se houver alertas críticos das conversões abertos. */
  conversoesAEntrar: boolean;
  /** Se as leads caíram (o motivo, em texto): no modo sozinho, nada se aplica sozinho. */
  quedaLeads: string | null;
  /** Quantas alterações o piloto já aplicou hoje. */
  aplicadasHoje: number;
};

/** O que o piloto pode propor. Fica de fora: remover campanhas e grupos (só à mão) e mostrar a quem se interessa. */
const PODE_PROPOR = new Set(['estado', 'orcamento', 'negativa', 'palavra', 'cpc', 'correspondencia', 'remover', 'horario', 'zonas', 'presenca', 'anuncio']);

/**
 * Tira os campos que a alteração não usa: a IA manda todos (o esquema estrito pede-os), vazios. Saem os null, os textos
 * vazios e os euros a 0 (num CPC, 0 é "voltar ao do grupo", que o lerPedido lê da falta do valor). As listas e o
 * sempre ficam: nas zonas, uma lista vazia de excluídas quer dizer "nenhuma".
 */
export function semNulos(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== null && v !== undefined && v !== '' && !(k === 'euros' && v === 0)));
}

/** O orçamento por dia que conta para o tecto: os orçamentos das campanhas activas, cada orçamento partilhado uma vez. */
export function orcamentoActivo(campanhas: Map<string, CampanhaSituacao>): number {
  const vistos = new Map<string, number>();
  for (const [id, c] of campanhas) if (c.estado === 'ENABLED') vistos.set(c.orcamento || id, c.orcamentoDia);
  return [...vistos.values()].reduce((a, b) => a + b, 0);
}

/** O gasto do mês, se os orçamentos de agora se mantiverem até ao fim (a Google gasta em média o orçamento por dia). */
export function projeccaoMes(s: Pick<Situacao, 'campanhas' | 'gastoMes' | 'diasRestantes'>): number {
  return Math.round((s.gastoMes + orcamentoActivo(s.campanhas) * s.diasRestantes) * 100) / 100;
}

/** As leads dos últimos 7 dias comparadas com as dos 7 antes: caíram, se eram 10 ou mais e ficaram abaixo de 60 %. */
export function quedaDeLeads(ultimos7: number, anteriores7: number): string | null {
  if (anteriores7 < 10 || ultimos7 >= anteriores7 * 0.6) return null;
  return 'as leads caíram de ' + anteriores7 + ' para ' + ultimos7 + ' (últimos 7 dias contra os 7 antes)';
}

const pct = (antes: number, depois: number) => (antes > 0 ? (Math.abs(depois - antes) / antes) * 100 : Infinity);

/** O que se muda, para não haver duas propostas sobre a mesma coisa no mesmo relatório. */
function alvo(p: Pedido): string {
  switch (p.accao) {
    case 'estado':
    case 'remover':
      return p.tipo + ':' + p.id;
    case 'cpc':
    case 'correspondencia':
      return 'palavra:' + p.id;
    case 'orcamento':
    case 'horario':
    case 'zonas':
    case 'presenca':
      return p.accao + ':' + p.campanha;
    case 'negativa':
    case 'palavra':
      return p.accao + ':' + (p.accao === 'palavra' ? p.grupo : (p.grupo ?? p.campanha)) + ':' + p.texto;
    case 'anuncio':
      return 'anuncio:' + p.grupo;
  }
}

/** Se o que se muda existe na conta (pelos dados de hoje). Devolve o motivo, se não. */
function existe(p: Pedido, s: Situacao): string | null {
  const semCampanha = (id: string) => (!s.campanhas.has(id) || s.campanhas.get(id)!.estado === 'REMOVED' ? 'A campanha ' + id + ' não existe na conta.' : null);
  const semPalavra = (id: string) => (!s.palavras.has(id) || s.palavras.get(id)!.estado === 'REMOVED' ? 'A palavra-chave ' + id + ' não existe na conta.' : null);
  switch (p.accao) {
    case 'estado':
      if (p.tipo === 'campanha') return semCampanha(p.id);
      if (p.tipo === 'grupo') return s.grupos.has(p.id) ? null : 'O grupo ' + p.id + ' não existe na conta.';
      if (p.tipo === 'palavra') return semPalavra(p.id);
      return s.anuncios.has(p.id) ? null : 'O anúncio ' + p.id + ' não existe na conta.';
    case 'remover':
      return p.tipo === 'palavra' ? semPalavra(p.id) : null;
    case 'cpc':
    case 'correspondencia':
      return semPalavra(p.id);
    case 'orcamento':
    case 'horario':
    case 'zonas':
    case 'presenca':
      return semCampanha(p.campanha);
    case 'negativa':
    case 'palavra':
    case 'anuncio': {
      const c = semCampanha(p.campanha);
      if (c) return c;
      const g = p.grupo ? s.grupos.get(p.grupo) : null;
      if (p.grupo && (!g || g.campanha !== p.campanha)) return 'O grupo ' + p.grupo + ' não existe nessa campanha.';
      return null;
    }
  }
}

/** Se a alteração pode ser aplicada pelo piloto sem ninguém (modo sozinho). Devolve o motivo, se não. */
function precisaDePessoa(p: Pedido, s: Situacao, c: ConfigPiloto): string | null {
  switch (p.accao) {
    case 'estado':
      return p.tipo === 'palavra' ? null : 'Pausar ou activar ' + (p.tipo === 'campanha' ? 'uma campanha' : p.tipo === 'grupo' ? 'um grupo' : 'um anúncio') + ' pede aprovação.';
    case 'negativa':
      return null;
    case 'palavra':
      return p.correspondencia === 'BROAD' ? 'Uma palavra-chave de correspondência ampla pede aprovação.' : null;
    case 'orcamento': {
      const antes = s.campanhas.get(p.campanha)?.orcamentoDia ?? 0;
      return pct(antes, p.euros) > c.maxMudancaPct ? 'Muda o orçamento mais de ' + c.maxMudancaPct + ' % num dia: pede aprovação.' : null;
    }
    case 'cpc': {
      const antes = s.palavras.get(p.id)?.cpcEfectivo ?? 0;
      if (p.euros == null) return 'Voltar ao CPC do grupo pede aprovação.';
      return pct(antes, p.euros) > c.maxMudancaPct ? 'Muda o CPC mais de ' + c.maxMudancaPct + ' % num dia: pede aprovação.' : null;
    }
    case 'anuncio':
      return 'Um anúncio novo pede sempre aprovação.';
    default:
      return 'Esta alteração (' + p.accao + ') pede sempre aprovação.';
  }
}

/** Decide o que se faz com cada proposta, pela ordem em que vieram (a IA põe primeiro as mais importantes). */
export function avaliar(propostas: PropostaIA[], s: Situacao, c: ConfigPiloto, modo: ModoPiloto = c.modo): Avaliacao[] {
  // Uma cópia das campanhas, para o tecto contar com as propostas anteriores do mesmo relatório.
  const campanhas = new Map([...s.campanhas].map(([id, x]) => [id, { ...x }]));
  const vistos = new Set<string>();
  let automaticas = 0;
  return propostas.map((x) => {
    const base = { bruto: x.pedido, porque: x.porque, esperado: x.esperado, prioridade: x.prioridade };
    const recusa = (motivo: string, pedido: Pedido | null = null): Avaliacao => ({ ...base, pedido, decisao: 'recusada', motivo });
    const p = lerPedido(semNulos(x.pedido));
    if (typeof p === 'string') return recusa(p);
    if (!PODE_PROPOR.has(p.accao)) return recusa('O piloto não faz esta alteração.', p);
    if (p.accao === 'remover' && p.tipo !== 'palavra') return recusa('Remover campanhas e grupos só se faz à mão.', p);
    if (p.accao === 'presenca' && p.presenca !== 'PRESENCE') return recusa('O piloto não mostra os anúncios a quem só se interessa pelas zonas.', p);
    const falta = existe(p, s);
    if (falta) return recusa(falta, p);
    const a = alvo(p);
    if (vistos.has(a)) return recusa('Repete outra proposta deste relatório.', p);
    vistos.add(a);

    // O tecto do mês: só conta o que faz gastar mais (subir um orçamento, activar uma campanha).
    const antes = projeccaoMes({ campanhas, gastoMes: s.gastoMes, diasRestantes: s.diasRestantes });
    const depois = new Map([...campanhas].map(([id, v]) => [id, { ...v }]));
    if (p.accao === 'orcamento') depois.get(p.campanha)!.orcamentoDia = p.euros;
    if (p.accao === 'estado' && p.tipo === 'campanha') depois.get(p.id)!.estado = p.estado;
    const projeccao = projeccaoMes({ campanhas: depois, gastoMes: s.gastoMes, diasRestantes: s.diasRestantes });
    if (projeccao > antes && projeccao > c.tectoMensal) {
      return recusa('Com esta alteração, o mês acabaria em ' + projeccao.toFixed(0) + ' €, acima do tecto de ' + c.tectoMensal + ' €.', p);
    }
    const sobe = (p.accao === 'cpc' && (p.euros == null || p.euros > (s.palavras.get(p.id)?.cpcEfectivo ?? 0))) || projeccao > antes;
    if (!s.conversoesAEntrar && sobe) return recusa('As conversões não estão a entrar (há alertas críticos): não se sobe o CPC nem o gasto.', p);
    for (const [id, v] of depois) campanhas.set(id, v);

    if (modo === 'sombra' || modo === 'desligado') return { ...base, pedido: p, decisao: 'sombra', motivo: null };
    if (modo === 'aprovacao') return { ...base, pedido: p, decisao: 'aprovar', motivo: null };
    const pessoa = s.quedaLeads ? 'Nada se aplica sozinho: ' + s.quedaLeads + '.' : precisaDePessoa(p, s, c);
    if (pessoa) return { ...base, pedido: p, decisao: 'aprovar', motivo: pessoa };
    if (s.aplicadasHoje + automaticas >= c.maxAlteracoesDia) {
      return { ...base, pedido: p, decisao: 'aprovar', motivo: 'Já se aplicaram ' + c.maxAlteracoesDia + ' alterações hoje (o máximo das Definições).' };
    }
    automaticas++;
    return { ...base, pedido: p, decisao: 'aplicar', motivo: null };
  });
}

const comCorresp = (t: string, c: string) => (c === 'EXACT' ? '[' + t + ']' : c === 'PHRASE' ? '"' + t + '"' : t);
const eur = (v: number) => v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

/** A proposta numa frase, com os nomes de hoje (para o relatório e o email). */
export function descrever(p: Pedido | null, bruto: Record<string, unknown>, s: Situacao): string {
  if (!p) return 'Proposta inválida (' + String(bruto.accao ?? '?') + ')';
  const camp = (id: string) => s.campanhas.get(id)?.nome ?? id;
  const pal = (id: string) => {
    const x = s.palavras.get(id);
    return x ? comCorresp(x.texto, x.correspondencia) + ' (' + camp(x.campanha) + ')' : id;
  };
  const grupo = (id: string) => s.grupos.get(id)?.nome ?? id;
  switch (p.accao) {
    case 'estado': {
      const v = p.estado === 'PAUSED' ? 'Pausar' : 'Activar';
      if (p.tipo === 'campanha') return v + ' a campanha ' + camp(p.id);
      if (p.tipo === 'grupo') return v + ' o grupo ' + grupo(p.id);
      if (p.tipo === 'palavra') return v + ' a palavra-chave ' + pal(p.id);
      return v + ' o anúncio ' + p.id;
    }
    case 'orcamento': {
      const antes = s.campanhas.get(p.campanha)?.orcamentoDia;
      return 'Orçamento de ' + camp(p.campanha) + ': ' + (antes != null ? eur(antes) + ' → ' : '') + eur(p.euros) + ' por dia';
    }
    case 'negativa':
      return 'Negativa ' + comCorresp(p.texto, p.correspondencia) + ' em ' + (p.nivel === 'grupo' && p.grupo ? 'o grupo ' + grupo(p.grupo) : camp(p.campanha));
    case 'palavra':
      return 'Juntar a palavra-chave ' + comCorresp(p.texto, p.correspondencia) + ' ao grupo ' + grupo(p.grupo) + ' (' + camp(p.campanha) + ')';
    case 'cpc': {
      const antes = s.palavras.get(p.id)?.cpcEfectivo;
      return 'CPC máximo de ' + pal(p.id) + ': ' + (antes ? eur(antes) + ' → ' : '') + (p.euros == null ? 'o do grupo' : eur(p.euros));
    }
    case 'correspondencia':
      return 'Mudar a palavra-chave ' + pal(p.id) + ' para ' + (p.correspondencia === 'EXACT' ? 'exacta' : p.correspondencia === 'PHRASE' ? 'frase' : 'ampla');
    case 'remover':
      return 'Remover ' + (p.tipo === 'palavra' ? 'a palavra-chave ' + pal(p.id) : p.tipo === 'grupo' ? 'o grupo ' + grupo(p.id) : 'a campanha ' + camp(p.id));
    case 'horario':
      return 'Horário de ' + camp(p.campanha) + ': ' + (p.sempre ? 'sempre' : resumoHorario(p.intervalos));
    case 'zonas':
      return 'Zonas de ' + camp(p.campanha) + ': ' + p.incluir.length + ' incluídas' + (p.excluir.length ? ', ' + p.excluir.length + ' excluídas' : '');
    case 'presenca':
      return 'A quem mostra ' + camp(p.campanha) + ': ' + (p.presenca === 'PRESENCE' ? 'só quem está nas zonas' : 'também quem se interessa');
    case 'anuncio':
      return 'Novo anúncio no grupo ' + grupo(p.grupo) + ' (' + camp(p.campanha) + '): ' + p.titulos.slice(0, 3).join(' | ') + (p.titulos.length > 3 ? ' …' : '');
  }
}

