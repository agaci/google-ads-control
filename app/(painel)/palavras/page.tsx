// Palavras-chave: as do período, com a correspondência, o estado, o índice de qualidade e as métricas; as que gastam
// sem converter; e as activas que não tiveram nenhuma impressão. Lê da nossa BD: não gasta quota.

import Alterar from '../_comuns/Alterar';
import { AvisoEscrita } from '../_comuns/AvisoEscrita';
import { FiltroCampanha, Periodos } from '../_comuns/Filtros';
import { estadoEscrita } from '@/lib/escrita/guarda';
import { hojeNaConta, intervalo, lerPeriodo, NOMES, PERIODOS } from '@/lib/gads/campanhas';
import { comCorrespondencia, euros, inteiro, pct, porCada, umaCasa } from '@/lib/formato';
import { listaCampanhas, nomes, palavrasDoPeriodo, palavrasSemImpressoes } from '@/lib/leitura';
import { diaCurto } from '@/lib/tempo';

export const metadata = { title: 'Palavras-chave' };

const LIMITE = 300;

function Qualidade({ q }: { q: number | null }) {
  if (q == null) return <span className="gc-sub">—</span>;
  const classe = q >= 7 ? 'ds-tag--ok' : q >= 5 ? 'ds-tag--muted' : 'ds-tag--danger';
  return <span className={'ds-tag ' + classe}>{q}/10</span>;
}

export default async function Palavras({ searchParams }: { searchParams: Promise<{ periodo?: string; campanha?: string; so?: string }> }) {
  const sp = await searchParams;
  const periodo = lerPeriodo(sp.periodo);
  const campanha = sp.campanha || undefined;
  const semConversoes = sp.so === 'sem-conversoes';
  const i = intervalo(periodo, hojeNaConta());
  const [linhas, n, paradas, escrita] = await Promise.all([palavrasDoPeriodo(i, { campanha, semConversoes }), nomes(), palavrasSemImpressoes(i, campanha), estadoEscrita()]);
  const mostradas = linhas.slice(0, LIMITE);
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
                        {escrita.ligada && p && (p.estado === 'ENABLED' || p.estado === 'PAUSED') && (
                          <div className="gc-accoes">
                            {p.estado === 'ENABLED' ? (
                              <Alterar rotulo="Pausar" pedido={{ accao: 'estado', tipo: 'palavra', id: p._id, estado: 'PAUSED' }} perigo />
                            ) : (
                              <Alterar rotulo="Activar" pedido={{ accao: 'estado', tipo: 'palavra', id: p._id, estado: 'ENABLED' }} />
                            )}
                          </div>
                        )}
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ds-note">Só as de campanhas e grupos activos. Podem estar a ser tapadas por outras palavras, ou ter muito poucas pesquisas.</p>
        </div>
      )}
    </>
  );
}
