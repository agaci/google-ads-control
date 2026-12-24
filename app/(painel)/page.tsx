// Visão geral (fase 0): as campanhas do período, lidas ao vivo da Google. Prova que a ligação lê dados.
// Na fase 1 passa a ler da nossa BD (sincronizada pelo worker), com o gráfico por dia e a comparação com o período
// anterior.

import Link from 'next/link';
import { pesquisarErroLegivel } from './_comuns/erros';
import { campanhasDoPeriodo, NOMES, PERIODOS, type Campanha, type Periodo } from '@/lib/gads/campanhas';
import { clienteId, estadoConta } from '@/lib/gads/conta';
import { euros, inteiro, pct, porCada, umaCasa } from '@/lib/formato';

export const metadata = { title: 'Visão geral' };

function estadoTag(estado: string) {
  const classe = estado === 'ENABLED' ? 'ds-tag--ok' : estado === 'PAUSED' ? 'ds-tag--warn' : 'ds-tag--muted';
  return <span className={'ds-tag ' + classe}>{NOMES[estado] ?? estado}</span>;
}

export default async function VisaoGeral({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  const { periodo: p } = await searchParams;
  const periodo: Periodo = p && p in PERIODOS ? (p as Periodo) : 'LAST_30_DAYS';

  if (!estadoConta().ok || !clienteId()) {
    return (
      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Ligação à Google por configurar
        </h2>
        <p>
          Ainda não há acesso à conta Google Ads. Veja o que falta em <Link href="/ligacao">Ligação à Google</Link>.
        </p>
      </div>
    );
  }

  let campanhas: Campanha[] = [];
  let falha: { texto: string; ajuda?: string } | null = null;
  try {
    campanhas = await campanhasDoPeriodo(periodo);
  } catch (e) {
    falha = pesquisarErroLegivel(e);
  }

  const t = campanhas.reduce(
    (a, c) => ({ impressoes: a.impressoes + c.impressoes, cliques: a.cliques + c.cliques, custo: a.custo + c.custo, conversoes: a.conversoes + c.conversoes }),
    { impressoes: 0, cliques: 0, custo: 0, conversoes: 0 },
  );

  return (
    <>
      <div className="gc-filtros">
        {(Object.keys(PERIODOS) as Periodo[]).map((k) => (
          <Link key={k} href={'/?periodo=' + k} className={'ds-pill ds-pill--muted' + (k === periodo ? ' is-activo' : '')}>
            {PERIODOS[k]}
          </Link>
        ))}
      </div>

      {falha ? (
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" style={{ background: 'var(--ds-danger)' }} />
            A Google não respondeu
          </h2>
          <p className="ds-erro">{falha.texto}</p>
          {falha.ajuda && <p className="ds-note ds-note--warn">{falha.ajuda}</p>}
        </div>
      ) : (
        <>
          <div className="ds-card">
            <div className="ds-stats">
              <span className="ds-stat">Custo <b>{euros(t.custo)}</b></span>
              <span className="ds-stat">Impressões <b>{inteiro(t.impressoes)}</b></span>
              <span className="ds-stat">Cliques <b>{inteiro(t.cliques)}</b></span>
              <span className="ds-stat">CTR <b>{pct(t.cliques, t.impressoes)}</b></span>
              <span className="ds-stat">CPC médio <b>{porCada(t.custo, t.cliques)}</b></span>
              <span className="ds-stat">Conversões <b>{umaCasa(t.conversoes)}</b></span>
              <span className="ds-stat">Custo / conversão <b>{porCada(t.custo, t.conversoes)}</b></span>
            </div>
          </div>

          <div className="ds-card">
            <h2 className="ds-card-title">
              <span className="ds-dot" />
              Campanhas · {PERIODOS[periodo]}
            </h2>
            {campanhas.length === 0 ? (
              <p className="ds-note">Nenhuma campanha com impressões neste período.</p>
            ) : (
              <div className="ds-scroll">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>Campanha</th>
                      <th>Estado</th>
                      <th>Licitação</th>
                      <th className="ds-num">Orçamento/dia</th>
                      <th className="ds-num">Impressões</th>
                      <th className="ds-num">Cliques</th>
                      <th className="ds-num">CTR</th>
                      <th className="ds-num">Custo</th>
                      <th className="ds-num">Conv.</th>
                      <th className="ds-num">Custo/conv.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {campanhas.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <span className="ds-nr">{c.nome}</span>
                          <div style={{ color: 'var(--ds-muted)', fontSize: 12 }}>{NOMES[c.tipo] ?? c.tipo}</div>
                        </td>
                        <td>{estadoTag(c.estado)}</td>
                        <td>{NOMES[c.licitacao] ?? c.licitacao}</td>
                        <td className="ds-num">{euros(c.orcamentoDia)}</td>
                        <td className="ds-num">{inteiro(c.impressoes)}</td>
                        <td className="ds-num">{inteiro(c.cliques)}</td>
                        <td className="ds-num">{pct(c.cliques, c.impressoes)}</td>
                        <td className="ds-num">{euros(c.custo)}</td>
                        <td className="ds-num">{umaCasa(c.conversoes)}</td>
                        <td className="ds-num">{porCada(c.custo, c.conversoes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="ds-note">
              Lido agora da Google (gasta uma operação da quota diária). Os números de hoje e de ontem ainda podem mudar: as métricas
              chegam com umas horas de atraso, e as conversões contam no dia do clique.
            </p>
          </div>
        </>
      )}
    </>
  );
}
