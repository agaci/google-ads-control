// As alterações que a app sabe fazer (fase 2) e o plano de cada uma: o que muda (antes e depois), as operações a mandar
// à Google, os avisos e os travões. Puro: sem BD nem rede (testes em tests/unit/escrita.test.ts). O que fala com a
// Google (ler o estado de agora, pré-visualizar, aplicar) está em executar.ts.
//
// Fica de fora, de propósito: a estratégia e os alvos de licitação (CLAUDE.md: não mexer na licitação nem no CPA alvo
// sem conversões a entrar), criar campanhas e editar anúncios.

import { recurso, type ServicoEscrita } from '../gads/api';
import type { Travoes } from './travoes';

export { TRAVOES, type Travoes } from './travoes';

export type TipoEstado = 'campanha' | 'grupo' | 'palavra' | 'anuncio';
export type Correspondencia = 'EXACT' | 'PHRASE' | 'BROAD';

export type Pedido =
  | { accao: 'estado'; tipo: TipoEstado; id: string; estado: 'ENABLED' | 'PAUSED' }
  | { accao: 'orcamento'; campanha: string; euros: number }
  | { accao: 'negativa'; texto: string; correspondencia: Correspondencia; nivel: 'campanha' | 'grupo'; campanha: string; grupo?: string }
  | { accao: 'palavra'; texto: string; correspondencia: Correspondencia; grupo: string; campanha: string };


const ID = /^\d{1,20}$/;
const ID_DUPLO = /^\d{1,20}~\d{1,20}$/;
const CORRESPONDENCIAS: Correspondencia[] = ['EXACT', 'PHRASE', 'BROAD'];

/** Uma palavra-chave como a Google a aceita: até 80 caracteres e 10 palavras, sem símbolos de controlo. */
export function textoDePalavra(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!t || t.length > 80 || t.split(' ').length > 10 || /[!@%^()={};~`<>?\\|]/.test(t)) return null;
  return t;
}

/** O pedido do browser, validado. Devolve o pedido ou o motivo da recusa (em texto para o ecrã). */
export function lerPedido(v: unknown): Pedido | string {
  const o = (v ?? {}) as Record<string, unknown>;
  switch (o.accao) {
    case 'estado': {
      const tipo = o.tipo as TipoEstado;
      if (!['campanha', 'grupo', 'palavra', 'anuncio'].includes(tipo)) return 'Tipo inválido.';
      const id = String(o.id ?? '');
      if (!(tipo === 'campanha' || tipo === 'grupo' ? ID : ID_DUPLO).test(id)) return 'Identificador inválido.';
      if (o.estado !== 'ENABLED' && o.estado !== 'PAUSED') return 'Estado inválido.';
      return { accao: 'estado', tipo, id, estado: o.estado };
    }
    case 'orcamento': {
      const campanha = String(o.campanha ?? '');
      if (!ID.test(campanha)) return 'Campanha inválida.';
      const euros = Math.round(Number(String(o.euros ?? '').replace(',', '.')) * 100) / 100;
      if (!Number.isFinite(euros) || euros < 1 || euros > 10_000) return 'O orçamento tem de ser um valor entre 1 € e 10 000 € por dia.';
      return { accao: 'orcamento', campanha, euros };
    }
    case 'negativa':
    case 'palavra': {
      const texto = textoDePalavra(o.texto);
      if (!texto) return 'Texto inválido: até 80 caracteres e 10 palavras, sem símbolos especiais.';
      const correspondencia = o.correspondencia as Correspondencia;
      if (!CORRESPONDENCIAS.includes(correspondencia)) return 'Correspondência inválida.';
      const campanha = String(o.campanha ?? '');
      if (!ID.test(campanha)) return 'Campanha inválida.';
      if (o.accao === 'palavra') {
        const grupo = String(o.grupo ?? '');
        if (!ID.test(grupo)) return 'Grupo de anúncios inválido.';
        return { accao: 'palavra', texto, correspondencia, grupo, campanha };
      }
      const nivel = o.nivel === 'grupo' ? 'grupo' : 'campanha';
      const grupo = o.grupo == null || o.grupo === '' ? undefined : String(o.grupo);
      if (nivel === 'grupo' && (!grupo || !ID.test(grupo))) return 'Grupo de anúncios inválido.';
      return { accao: 'negativa', texto, correspondencia, nivel, campanha, ...(nivel === 'grupo' ? { grupo } : {}) };
    }
    default:
      return 'Alteração desconhecida.';
  }
}

// ---------- O que se lê da Google antes (e outra vez antes de aplicar, para ver se nada mudou entretanto) ----------

export type Vivo =
  | { accao: 'estado'; existe: boolean; estado: string; nome: string }
  | { accao: 'orcamento'; existe: boolean; orcamento: string; euros: number; partilhado: boolean; campanhas: number; nome: string }
  | { accao: 'negativa' | 'palavra'; existentes: { texto: string; correspondencia: string; negativa: boolean }[] };

/** O que tem de estar igual entre a pré-visualização e o aplicar. */
export function chaveDoVivo(v: Vivo): string {
  return JSON.stringify(v);
}

/** A consulta GAQL que lê o estado de agora do que se vai mudar (1 operação). */
export function gaqlDoVivo(p: Pedido): string {
  switch (p.accao) {
    case 'estado': {
      if (p.tipo === 'campanha') return `SELECT campaign.name, campaign.status FROM campaign WHERE campaign.id = ${p.id}`;
      if (p.tipo === 'grupo') return `SELECT ad_group.name, ad_group.status FROM ad_group WHERE ad_group.id = ${p.id}`;
      const [g, c] = p.id.split('~');
      if (p.tipo === 'palavra')
        return `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status FROM ad_group_criterion WHERE ad_group.id = ${g} AND ad_group_criterion.criterion_id = ${c}`;
      return `SELECT ad_group_ad.status, ad_group_ad.ad.responsive_search_ad.headlines FROM ad_group_ad WHERE ad_group.id = ${g} AND ad_group_ad.ad.id = ${c}`;
    }
    case 'orcamento':
      return `SELECT campaign.name, campaign.campaign_budget, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.reference_count FROM campaign WHERE campaign.id = ${p.campanha}`;
    case 'negativa':
      return p.nivel === 'campanha'
        ? `SELECT campaign_criterion.keyword.text, campaign_criterion.keyword.match_type, campaign_criterion.negative FROM campaign_criterion WHERE campaign.id = ${p.campanha} AND campaign_criterion.type = 'KEYWORD'`
        : `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.negative FROM ad_group_criterion WHERE ad_group.id = ${p.grupo} AND ad_group_criterion.type = 'KEYWORD'`;
    case 'palavra':
      return `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.negative FROM ad_group_criterion WHERE ad_group.id = ${p.grupo} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED'`;
  }
}

type Linha = {
  campaign?: { name?: string; status?: string; campaignBudget?: string };
  campaignBudget?: { amountMicros?: string; explicitlyShared?: boolean; referenceCount?: string };
  adGroup?: { name?: string; status?: string };
  adGroupCriterion?: { status?: string; negative?: boolean; keyword?: { text?: string; matchType?: string } };
  campaignCriterion?: { negative?: boolean; keyword?: { text?: string; matchType?: string } };
  adGroupAd?: { status?: string; ad?: { responsiveSearchAd?: { headlines?: { text?: string }[] } } };
};

/** As linhas da consulta para o Vivo. */
export function lerVivo(p: Pedido, linhas: Linha[]): Vivo {
  const l = linhas[0];
  switch (p.accao) {
    case 'estado': {
      if (!l) return { accao: 'estado', existe: false, estado: '', nome: '' };
      if (p.tipo === 'campanha') return { accao: 'estado', existe: true, estado: l.campaign?.status ?? '', nome: l.campaign?.name ?? '' };
      if (p.tipo === 'grupo') return { accao: 'estado', existe: true, estado: l.adGroup?.status ?? '', nome: l.adGroup?.name ?? '' };
      if (p.tipo === 'palavra') return { accao: 'estado', existe: true, estado: l.adGroupCriterion?.status ?? '', nome: l.adGroupCriterion?.keyword?.text ?? '' };
      return { accao: 'estado', existe: true, estado: l.adGroupAd?.status ?? '', nome: l.adGroupAd?.ad?.responsiveSearchAd?.headlines?.[0]?.text ?? '' };
    }
    case 'orcamento':
      return {
        accao: 'orcamento',
        existe: !!l,
        orcamento: l?.campaign?.campaignBudget ?? '',
        euros: Number(l?.campaignBudget?.amountMicros ?? 0) / 1_000_000,
        partilhado: l?.campaignBudget?.explicitlyShared === true,
        campanhas: Number(l?.campaignBudget?.referenceCount ?? 1),
        nome: l?.campaign?.name ?? '',
      };
    case 'negativa':
    case 'palavra':
      return {
        accao: p.accao,
        existentes: linhas
          .map((x) => x.campaignCriterion ?? x.adGroupCriterion)
          .filter((x): x is NonNullable<typeof x> => !!x?.keyword?.text)
          .map((x) => ({ texto: x.keyword!.text!.toLowerCase(), correspondencia: x.keyword!.matchType ?? '', negativa: x.negative === true })),
      };
  }
}

// ---------- O plano ----------

export type LinhaPlano = { campo: string; antes: string; depois: string };
export type Plano = {
  titulo: string;
  linhas: LinhaPlano[];
  servico: ServicoEscrita;
  operacoes: unknown[];
  avisos: string[];
  /** Se não estiver vazio, não se pode aplicar. */
  bloqueios: string[];
  /** Uma segunda confirmação, com este texto (ex.: uma subida grande de orçamento). */
  confirmarTambem: string | null;
};

export type Contexto = {
  travoes: Travoes;
  /** Os nomes da nossa BD (o vivo só traz o do que se muda). */
  nomeCampanha?: string;
  nomeGrupo?: string;
  /** Alertas críticos das conversões abertos: com eles, a licitação gasta às cegas. */
  alertasCriticos: string[];
};

const NOME_ESTADO: Record<string, string> = { ENABLED: 'Activa', PAUSED: 'Em pausa', REMOVED: 'Removida' };
const NOME_TIPO: Record<TipoEstado, string> = { campanha: 'Campanha', grupo: 'Grupo de anúncios', palavra: 'Palavra-chave', anuncio: 'Anúncio' };
const SERVICO: Record<TipoEstado, ServicoEscrita> = { campanha: 'campaigns', grupo: 'adGroups', palavra: 'adGroupCriteria', anuncio: 'adGroupAds' };
const COLECAO: Record<TipoEstado, string> = { campanha: 'campaigns', grupo: 'adGroups', palavra: 'adGroupCriteria', anuncio: 'adGroupAds' };
const NOME_CORRESP: Record<Correspondencia, string> = { EXACT: 'exacta', PHRASE: 'frase', BROAD: 'ampla' };
const comCorresp = (t: string, c: string) => (c === 'EXACT' ? '[' + t + ']' : c === 'PHRASE' ? '"' + t + '"' : t);
const eur = (v: number) => v.toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' });

function avisoConversoes(ctx: Contexto): string[] {
  return ctx.alertasCriticos.length
    ? ['Há alertas críticos das conversões abertos (' + ctx.alertasCriticos.join('; ') + '). Com as conversões a falhar, a licitação gasta sem saber o que resulta.']
    : [];
}

export function planear(p: Pedido, v: Vivo, ctx: Contexto): Plano {
  const avisos: string[] = [];
  const bloqueios: string[] = [];
  let confirmarTambem: string | null = null;

  if (p.accao === 'estado' && v.accao === 'estado') {
    const nome = v.nome || p.id;
    if (!v.existe) bloqueios.push('Não existe na conta (pode ter sido removido).');
    else if (v.estado === 'REMOVED') bloqueios.push('Está removido: não se pode activar nem pausar.');
    else if (v.estado === p.estado) bloqueios.push('Já está ' + (NOME_ESTADO[p.estado] ?? p.estado).toLowerCase() + '.');
    if (p.estado === 'ENABLED' && p.tipo === 'campanha') avisos.push(...avisoConversoes(ctx));
    if (p.estado === 'PAUSED' && p.tipo === 'campanha') avisos.push('Com a campanha em pausa, não há anúncios nem custo, e a licitação perde o ritmo; ao voltar, pode levar uns dias a estabilizar.');
    return {
      titulo: (p.estado === 'PAUSED' ? 'Pausar ' : 'Activar ') + NOME_TIPO[p.tipo].toLowerCase() + ' «' + nome + '»',
      linhas: [{ campo: 'Estado', antes: NOME_ESTADO[v.estado] ?? (v.estado || '—'), depois: NOME_ESTADO[p.estado] }],
      servico: SERVICO[p.tipo],
      operacoes: [{ update: { resourceName: recurso(COLECAO[p.tipo], p.id), status: p.estado }, updateMask: 'status' }],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  if (p.accao === 'orcamento' && v.accao === 'orcamento') {
    if (!v.existe || !v.orcamento) bloqueios.push('A campanha não existe, ou não tem orçamento próprio.');
    if (p.euros > ctx.travoes.orcamentoMax) bloqueios.push('Acima do máximo que a app aceita (' + eur(ctx.travoes.orcamentoMax) + ' por dia; muda-se nas Definições).');
    if (v.existe && Math.abs(p.euros - v.euros) < 0.005) bloqueios.push('O orçamento já é esse.');
    if (v.partilhado) avisos.push('Este orçamento é partilhado por ' + v.campanhas + ' campanhas: muda para todas.');
    const subida = v.euros > 0 ? ((p.euros - v.euros) / v.euros) * 100 : 0;
    if (subida > ctx.travoes.subidaPct) confirmarTambem = 'Confirmo a subida de ' + Math.round(subida) + ' % (de ' + eur(v.euros) + ' para ' + eur(p.euros) + ' por dia).';
    if (p.euros > v.euros) avisos.push(...avisoConversoes(ctx));
    avisos.push('A Google pode gastar até ao dobro do orçamento num dia, mas não mais do que 30,4 vezes o orçamento num mês.');
    return {
      titulo: 'Mudar o orçamento diário de «' + (v.nome || ctx.nomeCampanha || p.campanha) + '»',
      linhas: [{ campo: 'Orçamento por dia', antes: eur(v.euros), depois: eur(p.euros) }],
      servico: 'campaignBudgets',
      operacoes: [{ update: { resourceName: v.orcamento, amountMicros: String(Math.round(p.euros * 100) * 10_000) }, updateMask: 'amountMicros' }],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  if ((p.accao === 'negativa' || p.accao === 'palavra') && (v.accao === 'negativa' || v.accao === 'palavra')) {
    const negativa = p.accao === 'negativa';
    const igual = v.existentes.find((x) => x.texto === p.texto && x.correspondencia === p.correspondencia && x.negativa === negativa);
    if (igual) bloqueios.push('Já existe: ' + comCorresp(p.texto, p.correspondencia) + (negativa ? ' como negativa.' : ' como palavra-chave.'));
    const onde = p.accao === 'negativa' && p.nivel === 'campanha' ? 'na campanha «' + (ctx.nomeCampanha ?? p.campanha) + '»' : 'no grupo «' + (ctx.nomeGrupo ?? (p.accao === 'palavra' ? p.grupo : p.grupo ?? '')) + '»';
    if (negativa && p.correspondencia === 'BROAD')
      avisos.push('Uma negativa ampla bloqueia todas as pesquisas que tenham estas palavras, por qualquer ordem. Na dúvida, use frase ou exacta.');
    if (negativa) {
      const tapa = v.existentes.filter((x) => !x.negativa && x.texto.includes(p.texto));
      if (tapa.length) avisos.push('Pode tapar palavras-chave que já existem aqui: ' + tapa.slice(0, 3).map((x) => comCorresp(x.texto, x.correspondencia)).join(', ') + '.');
    }
    if (!negativa && p.correspondencia === 'BROAD') avisos.push('Em correspondência ampla, a Google mostra o anúncio também em pesquisas parecidas. Veja os termos nos dias a seguir.');
    const criterio = { keyword: { text: p.texto, matchType: p.correspondencia }, negative: negativa };
    const op =
      p.accao === 'negativa' && p.nivel === 'campanha'
        ? { create: { campaign: recurso('campaigns', p.campanha), ...criterio } }
        : { create: { adGroup: recurso('adGroups', p.accao === 'palavra' ? p.grupo : p.grupo!), ...criterio, ...(negativa ? {} : { status: 'ENABLED' }) } };
    return {
      titulo: (negativa ? 'Juntar a negativa ' : 'Juntar a palavra-chave ') + comCorresp(p.texto, p.correspondencia) + ' ' + onde,
      linhas: [
        { campo: negativa ? 'Palavra negativa' : 'Palavra-chave', antes: '—', depois: comCorresp(p.texto, p.correspondencia) },
        { campo: 'Correspondência', antes: '—', depois: NOME_CORRESP[p.correspondencia] },
      ],
      servico: p.accao === 'negativa' && p.nivel === 'campanha' ? 'campaignCriteria' : 'adGroupCriteria',
      operacoes: [op],
      avisos,
      bloqueios,
      confirmarTambem,
    };
  }

  throw new Error('O estado lido não corresponde ao pedido.');
}
