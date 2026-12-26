// Campanhas: todas as campanhas (também as em pausa), com o estado que o Google Ads mostra, o orçamento, a licitação, o
// horário e as zonas, e as métricas do período, e por baixo de cada uma os grupos de anúncios. Lê da nossa BD: não gasta
// quota. Com a escrita ligada: pausar e activar, orçamento, horário, zonas, a quem mostra, remover (fases 2 e 4).

import Alterar from '../_comuns/Alterar';
import { AvisoEscrita } from '../_comuns/AvisoEscrita';
import { Periodos } from '../_comuns/Filtros';
import { estadoEscrita } from '@/lib/escrita/guarda';
import { campanhasDoPeriodo, hojeNaConta, intervalo, lerPeriodo, NOMES, PERIODOS, type Campanha } from '@/lib/gads/campanhas';
import { euros, inteiro, pct, porCada, umaCasa } from '@/lib/formato';
import { gruposDoPeriodo, listaCampanhas, nomes, zonasEHorarios, type LinhaGrupo, type ZonasEHorario } from '@/lib/leitura';
import { resumoHorario } from '@/lib/sync/criterios';
import { diaCurto } from '@/lib/tempo';

export const metadata = { title: 'Campanhas' };

const tagEstado = (estado: string) => (
  <span className={'ds-tag ' + (estado === 'ENABLED' ? 'ds-tag--ok' : estado === 'PAUSED' ? 'ds-tag--warn' : 'ds-tag--muted')}>{NOMES[estado] ?? estado}</span>
);

/** O porquê do estado principal (LIMITED, NOT_ELIGIBLE…), em texto curto. */
const MOTIVOS: Record<string, string> = {
  BUDGET_CONSTRAINED: 'limitada pelo orçamento',
  BIDDING_STRATEGY_LEARNING: 'licitação em aprendizagem',
  BIDDING_STRATEGY_LIMITED: 'licitação limitada',
  BIDDING_STRATEGY_MISCONFIGURED: 'licitação mal configurada',
  BIDDING_STRATEGY_CONSTRAINED: 'licitação condicionada',
  CAMPAIGN_PAUSED: 'em pausa',
  CAMPAIGN_REMOVED: 'removida',
  CAMPAIGN_ENDED: 'terminada',
  HAS_ADS_LIMITED_BY_POLICY: 'anúncios limitados pelas políticas',
  HAS_ADS_DISAPPROVED: 'anúncios reprovados',
  MOST_ADS_UNDER_REVIEW: 'anúncios em revisão',
  MISSING_LEAD_FORM_EXTENSION: 'falta o formulário',
  NOT_ELIGIBLE: 'não elegível',
};

/** Só nestas o CPC máximo do grupo conta (nas automáticas, a Google ignora-o). */
const LICITACAO_MANUAL = new Set(['MANUAL_CPC', 'ENHANCED_CPC']);

/** Os botões de uma campanha ou de um grupo (só com a escrita ligada). */
function BotaoEstado({ tipo, id, estado }: { tipo: 'campanha' | 'grupo'; id: string; estado: string }) {
  if (estado !== 'ENABLED' && estado !== 'PAUSED') return null;
  return estado === 'ENABLED' ? (
    <Alterar rotulo="Pausar" pedido={{ accao: 'estado', tipo, id, estado: 'PAUSED' }} perigo />
  ) : (
    <Alterar rotulo="Activar" pedido={{ accao: 'estado', tipo, id, estado: 'ENABLED' }} />
  );
}

function Linha({ c, grupos, n, escrita, ze }: { c: Campanha; grupos: LinhaGrupo[]; n: Awaited<ReturnType<typeof nomes>>; escrita: boolean; ze?: ZonasEHorario }) {
  const motivos = c.motivos.map((m) => MOTIVOS[m]).filter(Boolean);
  const presenca = n.campanhas.get(c.id)?.presenca ?? '';
  const zonas = ze?.incluir ?? [];
  const textoZonas = zonas.length ? (zonas.length <= 3 ? zonas.map((z) => z.nome).join(', ') : zonas.length + ' zonas') : 'sem zonas (o mundo inteiro)';
  return (
    <>
      <tr>
        <td>
          <span className="ds-nr">{c.nome}</span>
          <div className="gc-sub">
            {NOMES[c.tipo] ?? c.tipo} · {NOMES[c.licitacao] ?? c.licitacao}
          </div>
          {c.estado !== 'REMOVED' && (
            <div className="gc-sub" title={zonas.map((z) => z.nome).join(', ')}>
              Horário: {resumoHorario(ze?.horario ?? [])} · {textoZonas}
              {(ze?.excluir.length ?? 0) > 0 ? ', ' + ze!.excluir.length + ' excluídas' : ''}
              {presenca === 'PRESENCE_OR_INTEREST' ? ' · também a quem se interessa' : ''}
            </div>
          )}
          {escrita && c.estado !== 'REMOVED' && (
            <div className="gc-accoes">
              <BotaoEstado tipo="campanha" id={c.id} estado={c.estado} />
              <Alterar rotulo="Orçamento" pedido={{ accao: 'orcamento', campanha: c.id }} campos={{ tipo: 'orcamento', euros: c.orcamentoDia }} />
              <Alterar rotulo="Horário" pedido={{ accao: 'horario', campanha: c.id }} campos={{ tipo: 'horario', intervalos: ze?.horario ?? [] }} />
              <Alterar rotulo="Zonas" pedido={{ accao: 'zonas', campanha: c.id }} campos={{ tipo: 'zonas', incluir: ze?.incluir ?? [], excluir: ze?.excluir ?? [] }} />
              <Alterar rotulo="A quem mostra" pedido={{ accao: 'presenca', campanha: c.id }} campos={{ tipo: 'presenca', actual: presenca }} />
              <Alterar rotulo="Remover" pedido={{ accao: 'remover', tipo: 'campanha', id: c.id }} perigo />
            </div>
          )}
        </td>
        <td>
          {tagEstado(c.estado)}
          {c.estado === 'ENABLED' && c.estadoPrimario && c.estadoPrimario !== 'ELIGIBLE' && (
            <div className="gc-sub">
              {NOMES[c.estadoPrimario] ?? c.estadoPrimario}
              {motivos.length ? ': ' + motivos.join(', ') : ''}
            </div>
          )}
        </td>
        <td className="ds-num">{euros(c.orcamentoDia)}</td>
        <td className="ds-num">{inteiro(c.impressoes)}</td>
        <td className="ds-num">{inteiro(c.cliques)}</td>
        <td className="ds-num">{pct(c.cliques, c.impressoes)}</td>
        <td className="ds-num">{porCada(c.custo, c.cliques)}</td>
        <td className="ds-num">{euros(c.custo)}</td>
        <td className="ds-num">{umaCasa(c.conversoes)}</td>
        <td className="ds-num">{pct(c.conversoes, c.cliques)}</td>
        <td className="ds-num">{porCada(c.custo, c.conversoes)}</td>
      </tr>
      {grupos.map((g) => {
        const doc = n.grupos.get(g.grupo);
        return (
          <tr key={g.grupo} className="gc-linha-grupo">
            <td>
              {doc?.nome ?? 'Grupo ' + g.grupo}
              {doc && doc.estado !== 'ENABLED' && <span className="gc-sub-inline">{NOMES[doc.estado] ?? doc.estado}</span>}
              {escrita && doc && (
                <div className="gc-accoes">
                  <BotaoEstado tipo="grupo" id={doc._id} estado={doc.estado} />
                  {doc.estado !== 'REMOVED' && <Alterar rotulo="Remover" pedido={{ accao: 'remover', tipo: 'grupo', id: doc._id }} perigo />}
                </div>
              )}
            </td>
            <td className="gc-sub">{doc && doc.cpcMax > 0 && LICITACAO_MANUAL.has(c.licitacao) ? 'CPC máx. ' + euros(doc.cpcMax) : ''}</td>
            <td />
            <td className="ds-num">{inteiro(g.impressoes)}</td>
            <td className="ds-num">{inteiro(g.cliques)}</td>
            <td className="ds-num">{pct(g.cliques, g.impressoes)}</td>
            <td className="ds-num">{porCada(g.custo, g.cliques)}</td>
            <td className="ds-num">{euros(g.custo)}</td>
            <td className="ds-num">{umaCasa(g.conversoes)}</td>
            <td className="ds-num">{pct(g.conversoes, g.cliques)}</td>
            <td className="ds-num">{porCada(g.custo, g.conversoes)}</td>
          </tr>
        );
      })}
    </>
  );
}

export default async function Campanhas({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  const periodo = lerPeriodo((await searchParams).periodo);
  const i = intervalo(periodo, hojeNaConta());
  const [comMetricas, grupos, n, escrita, ze] = await Promise.all([campanhasDoPeriodo(i), gruposDoPeriodo(i), nomes(), estadoEscrita(), zonasEHorarios()]);

  // As campanhas sem métricas no período também aparecem (a zeros), se não estiverem removidas.
  const vistas = new Set(comMetricas.map((c) => c.id));
  const semMetricas: Campanha[] = listaCampanhas(n)
    .filter((c) => !vistas.has(c._id))
    .map((c) => ({ id: c._id, nome: c.nome, estado: c.estado, tipo: c.tipo, licitacao: c.licitacao, orcamentoDia: c.orcamentoDia, estadoPrimario: c.estadoPrimario, motivos: c.motivos, impressoes: 0, cliques: 0, custo: 0, conversoes: 0 }));
  const todas = [...comMetricas, ...semMetricas];
  // Com a escrita ligada, também os grupos sem métricas (para os poder activar).
  const gruposDe = (id: string): LinhaGrupo[] => {
    const com = grupos.filter((g) => g.campanha === id && (g.impressoes > 0 || g.custo > 0)).sort((a, b) => b.custo - a.custo);
    if (!escrita.ligada) return com;
    const vistos = new Set(com.map((g) => g.grupo));
    const sem = [...n.grupos.values()]
      .filter((g) => g.campanha === id && g.estado !== 'REMOVED' && !vistos.has(g._id))
      .map((g) => ({ grupo: g._id, campanha: id, impressoes: 0, cliques: 0, custo: 0, conversoes: 0 }));
    return [...com, ...sem];
  };

  return (
    <>
      <Periodos base="/campanhas" actual={periodo} />
      <AvisoEscrita e={escrita} />
      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Campanhas · {PERIODOS[periodo]} ({diaCurto(i.de)} a {diaCurto(i.ate)})
        </h2>
        <div className="ds-scroll">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Campanha / grupo de anúncios</th>
                <th>Estado</th>
                <th className="ds-num">Orçamento/dia</th>
                <th className="ds-num">Impressões</th>
                <th className="ds-num">Cliques</th>
                <th className="ds-num">CTR</th>
                <th className="ds-num">CPC médio</th>
                <th className="ds-num">Custo</th>
                <th className="ds-num">Conv.</th>
                <th className="ds-num">Taxa conv.</th>
                <th className="ds-num">Custo/conv.</th>
              </tr>
            </thead>
            <tbody>
              {todas.map((c) => (
                <Linha key={c.id} c={c} grupos={gruposDe(c.id)} n={n} escrita={escrita.ligada} ze={ze.get(c.id)} />
              ))}
            </tbody>
          </table>
        </div>
        <p className="ds-note">
          Os números dos grupos de anúncios são a soma das palavras-chave deles. O estado e o orçamento são os de agora; as métricas, as do
          período.
        </p>
      </div>
    </>
  );
}
