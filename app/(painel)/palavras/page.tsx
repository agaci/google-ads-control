// Palavras-chave: as do período, com a correspondência, o estado, o índice de qualidade e as métricas; as que gastam
// sem converter; e as activas que não tiveram nenhuma impressão. Lê da nossa BD: não gasta quota.
// Com a escrita ligada (fase 4): juntar uma palavra a um grupo, e em cada uma pausar ou activar, mudar o CPC (só com
// licitação manual), mudar a correspondência e remover.

import Alterar from '../_comuns/Alterar';
import { AvisoEscrita } from '../_comuns/AvisoEscrita';
import { FiltroCampanha, Periodos } from '../_comuns/Filtros';
import { estadoEscrita } from '@/lib/escrita/guarda';
import { hojeNaConta, intervalo, lerPeriodo, NOMES, PERIODOS } from '@/lib/gads/campanhas';
import { comCorrespondencia, euros, inteiro, pct, porCada, umaCasa } from '@/lib/formato';
import { listaCampanhas, nomes, palavrasDoPeriodo, palavrasExistentes, palavrasSemImpressoes, type Nomes } from '@/lib/leitura';
import type { DocPalavra } from '@/lib/sync/estrutura';
import { diaCurto } from '@/lib/tempo';

export const metadata = { title: 'Palavras-chave' };

const LIMITE = 300;

function Qualidade({ q }: { q: number | null }) {
  if (q == null) return <span className="gc-sub">—</span>;
  const classe = q >= 7 ? 'ds-tag--ok' : q >= 5 ? 'ds-tag--muted' : 'ds-tag--danger';
  return <span className={'ds-tag ' + classe}>{q}/10</span>;
}

/** Os botões de uma palavra-chave (fase 4): pausar ou activar, CPC (só com licitação manual), correspondência, remover. */
function AccoesPalavra({ p, n }: { p: DocPalavra; n: Nomes }) {
  if (p.estado !== 'ENABLED' && p.estado !== 'PAUSED') return null;
  return (
    <div className="gc-accoes">
      {p.estado === 'ENABLED' ? (
        <Alterar rotulo="Pausar" pedido={{ accao: 'estado', tipo: 'palavra', id: p._id, estado: 'PAUSED' }} perigo />
      ) : (
        <Alterar rotulo="Activar" pedido={{ accao: 'estado', tipo: 'palavra', id: p._id, estado: 'ENABLED' }} />
      )}
      {n.campanhas.get(p.campanha)?.licitacao === 'MANUAL_CPC' && (
        <Alterar rotulo="CPC" pedido={{ accao: 'cpc', id: p._id }} campos={{ tipo: 'cpc', euros: p.cpc ?? null, efectivo: p.cpcEfectivo }} />
      )}
      <Alterar rotulo="Correspondência" pedido={{ accao: 'correspondencia', id: p._id }} campos={{ tipo: 'correspondencia', texto: p.texto, actual: p.correspondencia }} />
      <Alterar rotulo="Remover" pedido={{ accao: 'remover', tipo: 'palavra', id: p._id }} perigo />
    </div>
  );
}

export default async function Palavras({ searchParams }: { searchParams: Promise<{ periodo?: string; campanha?: string; so?: string }> }) {
  const sp = await searchParams;
  const periodo = lerPeriodo(sp.periodo);
  const campanha = sp.campanha || undefined;
  const semConversoes = sp.so === 'sem-conversoes';
  const i = intervalo(periodo, hojeNaConta());
  const [linhas, n, paradas, escrita, existentes] = await Promise.all([
    palavrasDoPeriodo(i, { campanha, semConversoes }),
    nomes(),
    palavrasSemImpressoes(i, campanha),
    estadoEscrita(),
    palavrasExistentes(campanha),
  ]);
  // As que existem e não aparecem em nenhuma das duas listas (em pausa, novas, em campanhas paradas): sem isto, não
  // havia onde as activar, mudar ou remover. Só com a lista completa (sem o filtro das que gastam sem converter).
  const jaListadas = new Set([...linhas.map((l) => l.id), ...paradas.map((p) => p._id)]);
  const outras = semConversoes ? [] : existentes.filter((p) => !jaListadas.has(p._id)).sort((a, b) => (a.estado === b.estado ? a.texto.localeCompare(b.texto, 'pt') : a.estado === 'ENABLED' ? -1 : 1));
  const mostradas = linhas.slice(0, LIMITE);
  // Os grupos onde se pode juntar uma palavra: os que não estão removidos, de campanhas que não estão removidas.
  const gruposParaJuntar = [...n.grupos.values()]
    .filter((g) => g.estado !== 'REMOVED' && (!campanha || g.campanha === campanha))
    .map((g) => ({ g, c: n.campanhas.get(g.campanha) }))
    .filter((x) => x.c && x.c.estado !== 'REMOVED')
    .sort((a, b) => (a.c!.estado === b.c!.estado ? 0 : a.c!.estado === 'ENABLED' ? -1 : 1) || (a.c!.nome + a.g.nome).localeCompare(b.c!.nome + b.g.nome, 'pt'))
    .map(({ g, c }) => ({ id: g._id, nome: (campanha ? '' : c!.nome + ' · ') + g.nome, campanha: g.campanha }));
  const t = linhas.reduce((a, l) => ({ custo: a.custo + l.custo, conversoes: a.conversoes + l.conversoes, cliques: a.cliques + l.cliques }), { custo: 0, conversoes: 0, cliques: 0 });

  return (
    <>
      <Periodos base="/palavras" actual={periodo} params={{ campanha, so: sp.so }} />
      <FiltroCampanha base="/palavras" periodo={periodo} campanhas={listaCampanhas(n)} campanha={campanha}>
        <label className="gc-escolha">
          <input type="checkbox" name="so" value="sem-conversoes" defaultChecked={semConversoes} />
          <span>Só as que gastam sem converter</span>
        </label>
      </FiltroCampanha>

      <AvisoEscrita e={escrita} />
      {escrita.ligada && gruposParaJuntar.length > 0 && (
        <p className="gc-botoes">
          <Alterar rotulo="Juntar palavra-chave" pedido={{ accao: 'palavra' }} campos={{ tipo: 'palavra', texto: '', grupos: gruposParaJuntar }} />
        </p>
      )}
      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          {semConversoes ? 'Palavras-chave com custo e sem conversões' : 'Palavras-chave'} · {PERIODOS[periodo]} ({diaCurto(i.de)} a {diaCurto(i.ate)})
        </h2>
        <p className="ds-stats">
          <span className="ds-stat">Palavras <b>{inteiro(linhas.length)}</b></span>
          <span className="ds-stat">Custo <b>{euros(t.custo)}</b></span>
          <span className="ds-stat">Cliques <b>{inteiro(t.cliques)}</b></span>
          <span className="ds-stat">Conversões <b>{umaCasa(t.conversoes)}</b></span>
        </p>
        {mostradas.length === 0 ? (
          <p className="ds-note">Nenhuma palavra-chave com métricas neste período.</p>
        ) : (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Palavra-chave</th>
                  <th>Campanha / grupo</th>
                  <th>Estado</th>
                  <th>Qualidade</th>
                  <th className="ds-num">Impressões</th>
                  <th className="ds-num">Cliques</th>
                  <th className="ds-num">CTR</th>
                  <th className="ds-num">CPC médio</th>
                  <th className="ds-num">Custo</th>
                  <th className="ds-num">Conv.</th>
                  <th className="ds-num">Custo/conv.</th>
                </tr>
              </thead>
              <tbody>
                {mostradas.map((l) => {
                  const p = l.palavra;
                  const g = n.grupos.get(l.grupo);
                  const c = n.campanhas.get(l.campanha);
                  const mau = l.conversoes === 0 && l.custo >= 20;
                  return (
                    <tr key={l.id}>
                      <td>
                        <span className="ds-nr">{p ? comCorrespondencia(p.texto, p.correspondencia) : 'Palavra ' + l.id}</span>
                        <div className="gc-sub">
                          {p ? NOMES[p.correspondencia] ?? p.correspondencia : 'já não existe'}
                          {p?.servico === 'RARELY_SERVED' ? ' · ' + NOMES.RARELY_SERVED : ''}
                        </div>
                      </td>
                      <td className="gc-sub">
                        {c?.nome ?? l.campanha}
                        <br />
                        {g?.nome ?? l.grupo}
                      </td>
                      <td>
                        {p ? <span className={'ds-tag ' + (p.estado === 'ENABLED' ? 'ds-tag--ok' : 'ds-tag--warn')}>{NOMES[p.estado] ?? p.estado}</span> : '—'}
                        {escrita.ligada && p && <AccoesPalavra p={p} n={n} />}
                      </td>
                      <td>
                        <Qualidade q={p?.qualidade ?? null} />
                      </td>
                      <td className="ds-num">{inteiro(l.impressoes)}</td>
                      <td className="ds-num">{inteiro(l.cliques)}</td>
                      <td className="ds-num">{pct(l.cliques, l.impressoes)}</td>
                      <td className="ds-num">{porCada(l.custo, l.cliques)}</td>
                      <td className="ds-num">{mau ? <b className="gc-mau">{euros(l.custo)}</b> : euros(l.custo)}</td>
                      <td className="ds-num">{umaCasa(l.conversoes)}</td>
                      <td className="ds-num">{porCada(l.custo, l.conversoes)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {linhas.length > LIMITE && <p className="ds-note">Mostram-se as {LIMITE} que gastaram mais, de {inteiro(linhas.length)}.</p>}
        <p className="ds-note">
          A vermelho, as que gastaram 20 € ou mais sem nenhuma conversão. O índice de qualidade é o de agora (a Google só o dá às palavras com
          pesquisas suficientes).
        </p>
      </div>

      {paradas.length > 0 && (
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" style={{ background: 'var(--ds-muted)' }} />
            Activas e sem nenhuma impressão no período ({paradas.length})
          </h2>
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Palavra-chave</th>
                  <th>Campanha / grupo</th>
                  <th>Serviço</th>
                  {escrita.ligada && <th />}
                </tr>
              </thead>
              <tbody>
                {paradas.slice(0, 100).map((p) => (
                  <tr key={p._id}>
                    <td>{comCorrespondencia(p.texto, p.correspondencia)}</td>
                    <td className="gc-sub">
                      {n.campanhas.get(p.campanha)?.nome} · {n.grupos.get(p.grupo)?.nome}
                    </td>
                    <td className="gc-sub">{p.servico === 'RARELY_SERVED' ? NOMES.RARELY_SERVED : NOMES[p.servico] ?? p.servico}</td>
                    {escrita.ligada && (
                      <td>
                        <AccoesPalavra p={p} n={n} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ds-note">Só as de campanhas e grupos activos. Podem estar a ser tapadas por outras palavras, ou ter muito poucas pesquisas.</p>
        </div>
      )}

      {outras.length > 0 && (
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" style={{ background: 'var(--ds-muted)' }} />
            Sem métricas no período ({outras.length})
          </h2>
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Palavra-chave</th>
                  <th>Campanha / grupo</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {outras.slice(0, LIMITE).map((p) => (
                  <tr key={p._id}>
                    <td>
                      <span className="ds-nr">{comCorrespondencia(p.texto, p.correspondencia)}</span>
                      <div className="gc-sub">{NOMES[p.correspondencia] ?? p.correspondencia}</div>
                    </td>
                    <td className="gc-sub">
                      {n.campanhas.get(p.campanha)?.nome ?? p.campanha}
                      <br />
                      {n.grupos.get(p.grupo)?.nome ?? p.grupo}
                    </td>
                    <td>
                      <span className={'ds-tag ' + (p.estado === 'ENABLED' ? 'ds-tag--ok' : 'ds-tag--warn')}>{NOMES[p.estado] ?? p.estado}</span>
                      {escrita.ligada && <AccoesPalavra p={p} n={n} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {outras.length > LIMITE && <p className="ds-note">Mostram-se {LIMITE}, de {inteiro(outras.length)}.</p>}
          <p className="ds-note">As que existem e não aparecem em cima: em pausa, acabadas de criar, ou em campanhas e grupos parados.</p>
        </div>
      )}
    </>
  );
}
