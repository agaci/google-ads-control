// Termos de pesquisa: o que as pessoas escreveram na Google antes de verem o anúncio, com a palavra-chave que o
// activou e as métricas. O filtro "candidatos a negativa" mostra os que tiveram cliques e nenhuma conversão. Na fase 2,
// daqui junta-se uma negativa com um clique; por agora só se vê. Lê da nossa BD: não gasta quota.

import Alterar from '../_comuns/Alterar';
import { AvisoEscrita } from '../_comuns/AvisoEscrita';
import { FiltroCampanha, Periodos } from '../_comuns/Filtros';
import { estadoEscrita } from '@/lib/escrita/guarda';
import { hojeNaConta, intervalo, lerPeriodo, NOMES, PERIODOS, type Periodo } from '@/lib/gads/campanhas';
import { comCorrespondencia, euros, inteiro, pct, porCada, umaCasa } from '@/lib/formato';
import { listaCampanhas, nomes, termosDoPeriodo } from '@/lib/leitura';
import { diaCurto } from '@/lib/tempo';

export const metadata = { title: 'Termos de pesquisa' };

// Os termos só se guardam de 90 dias para trás (são muitas linhas).
const PERIODOS_TERMOS: Periodo[] = ['LAST_7_DAYS', 'LAST_14_DAYS', 'LAST_30_DAYS', 'LAST_90_DAYS', 'THIS_MONTH', 'LAST_MONTH'];

export default async function Termos({ searchParams }: { searchParams: Promise<{ periodo?: string; campanha?: string; so?: string; q?: string }> }) {
  const sp = await searchParams;
  const periodo = lerPeriodo(sp.periodo);
  const campanha = sp.campanha || undefined;
  const candidatos = sp.so === 'candidatos';
  const texto = (sp.q ?? '').trim().slice(0, 80) || undefined;
  const i = intervalo(periodo, hojeNaConta());
  const [{ linhas, total }, n, escrita] = await Promise.all([termosDoPeriodo(i, { campanha, candidatos, texto }), nomes(), estadoEscrita()]);
  const t = linhas.reduce((a, l) => ({ custo: a.custo + l.custo, cliques: a.cliques + l.cliques }), { custo: 0, cliques: 0 });

  return (
    <>
      <Periodos base="/termos" actual={periodo} params={{ campanha, so: sp.so, q: texto }} so={PERIODOS_TERMOS} />
      <FiltroCampanha base="/termos" periodo={periodo} campanhas={listaCampanhas(n)} campanha={campanha}>
        <input className="ds-input" type="search" name="q" defaultValue={texto ?? ''} placeholder="Procurar um termo" maxLength={80} />
        <label className="gc-escolha">
          <input type="checkbox" name="so" value="candidatos" defaultChecked={candidatos} />
          <span>Só candidatos a negativa</span>
        </label>
      </FiltroCampanha>

      <AvisoEscrita e={escrita} />
      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          {candidatos ? 'Candidatos a palavra negativa' : 'Termos de pesquisa'} · {PERIODOS[periodo]} ({diaCurto(i.de)} a {diaCurto(i.ate)})
        </h2>
        <p className="ds-stats">
          <span className="ds-stat">Termos <b>{inteiro(total)}</b></span>
          {linhas.length < total && <span className="ds-stat">(mostram-se os {linhas.length} que gastaram mais)</span>}
          <span className="ds-stat">Custo destes <b>{euros(t.custo)}</b></span>
          <span className="ds-stat">Cliques <b>{inteiro(t.cliques)}</b></span>
        </p>
        {linhas.length === 0 ? (
          <p className="ds-note">Nenhum termo com estes filtros.</p>
        ) : (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Termo de pesquisa</th>
                  <th>Activado por</th>
                  <th>Campanha / grupo</th>
                  <th className="ds-num">Impressões</th>
                  <th className="ds-num">Cliques</th>
                  <th className="ds-num">CTR</th>
                  <th className="ds-num">Custo</th>
                  <th className="ds-num">Conv.</th>
                  <th className="ds-num">Custo/conv.</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((l) => {
                  const estado = l.estados.find((e) => e && e !== 'NONE');
                  const palavras = l.palavras.filter((p) => p !== '|').map((p) => {
                    const [txt, tipo] = p.split('|');
                    return comCorrespondencia(txt, tipo);
                  });
                  const mau = l.conversoes === 0 && l.cliques >= 2;
                  return (
                    <tr key={l.termo}>
                      <td>
                        <span className="ds-nr">{l.termo}</span>
                        {estado && <div className="gc-sub">{NOMES[estado] ?? estado}</div>}
                        {escrita.ligada && l.campanhas.length === 1 && (
                          <div className="gc-accoes">
                            <Alterar
                              rotulo="Negativa"
                              pedido={{ accao: 'negativa', campanha: l.campanhas[0] }}
                              campos={{ tipo: 'negativa', texto: l.termo, grupos: l.grupos.map((g) => ({ id: g, nome: n.grupos.get(g)?.nome ?? g })) }}
                              perigo
                            />
                            {!l.estados.includes('ADDED') && (
                              <Alterar
                                rotulo="Palavra-chave"
                                pedido={{ accao: 'palavra', campanha: l.campanhas[0] }}
                                campos={{ tipo: 'palavra', texto: l.termo, grupos: l.grupos.map((g) => ({ id: g, nome: n.grupos.get(g)?.nome ?? g })) }}
                              />
                            )}
                          </div>
                        )}
                      </td>
                      <td className="gc-sub">
                        {palavras.slice(0, 3).join(', ')}
                        {palavras.length > 3 ? ' e mais ' + (palavras.length - 3) : ''}
                      </td>
                      <td className="gc-sub">
                        {l.campanhas.map((c) => n.campanhas.get(c)?.nome ?? c).join(', ')}
                        <br />
                        {l.grupos
                          .slice(0, 2)
                          .map((g) => n.grupos.get(g)?.nome ?? g)
                          .join(', ')}
                        {l.grupos.length > 2 ? ' e mais ' + (l.grupos.length - 2) : ''}
                      </td>
                      <td className="ds-num">{inteiro(l.impressoes)}</td>
                      <td className="ds-num">{inteiro(l.cliques)}</td>
                      <td className="ds-num">{pct(l.cliques, l.impressoes)}</td>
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
        <p className="ds-note">
          Candidatos a negativa: 2 cliques ou mais e nenhuma conversão no período, e que ainda não são negativas. A Google não mostra os
          termos com poucas pesquisas (privacidade), por isso a soma fica abaixo do total da campanha. Antes de juntar uma negativa, veja se o
          termo não traz leads por outro caminho (o telefone, por exemplo).
        </p>
      </div>
    </>
  );
}
