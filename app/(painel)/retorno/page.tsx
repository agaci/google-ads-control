// Retorno (fase 3): o que cada campanha e cada palavra-chave trouxe de facto. O custo e os cliques do período, ao lado
// das leads que vieram desses cliques, dos clientes que elas deram e do que eles fizeram (serviços, receita, margem).
// Lê da nossa BD (yb_gads.leads, que o worker preenche em lib/negocio/negocio.ts): não gasta quota nem lê a weby.

import { FiltroCampanha, Periodos } from '../_comuns/Filtros';
import { hojeNaConta, intervalo, lerPeriodo, PERIODOS } from '@/lib/gads/campanhas';
import { comCorrespondencia, euros, inteiro, porCada } from '@/lib/formato';
import { listaCampanhas, nomes } from '@/lib/leitura';
import { configLeads, estadoNegocio } from '@/lib/negocio/negocio';
import { haLeads, palavrasPorId, retornoDoPeriodo, type LinhaRetorno } from '@/lib/negocio/leitura';
import { HORIZONTE_DIAS } from '@/lib/negocio/atribuir';
import { diaCurto, haQuanto } from '@/lib/tempo';

export const metadata = { title: 'Retorno' };

const LIMITE_PALAVRAS = 100;
const X = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** A margem por cada euro gasto: "×1,8"; traço sem custo. */
const vezes = (margem: number, custo: number) => (custo > 0 ? '×' + X.format(margem / custo) : '—');

function Colunas({ primeira }: { primeira: string }) {
  return (
    <tr>
      <th>{primeira}</th>
      <th className="ds-num">Custo</th>
      <th className="ds-num">Cliques</th>
      <th className="ds-num">Leads</th>
      <th className="ds-num">Custo/lead</th>
      <th className="ds-num">Clientes</th>
      <th className="ds-num">Novos</th>
      <th className="ds-num">Custo/cliente novo</th>
      <th className="ds-num">Serviços</th>
      <th className="ds-num">Receita</th>
      <th className="ds-num">Margem</th>
      <th className="ds-num">Margem/custo</th>
    </tr>
  );
}

function Numeros({ l }: { l: LinhaRetorno }) {
  const mau = l.custo >= 50 && l.clientes === 0;
  return (
    <>
      <td className="ds-num">{mau ? <b className="gc-mau">{euros(l.custo)}</b> : euros(l.custo)}</td>
      <td className="ds-num">{inteiro(l.cliques)}</td>
      <td className="ds-num">{inteiro(l.leads)}</td>
      <td className="ds-num">{porCada(l.custo, l.leads)}</td>
      <td className="ds-num">{inteiro(l.clientes)}</td>
      <td className="ds-num">{inteiro(l.novos)}</td>
      <td className="ds-num">{porCada(l.custo, l.novos)}</td>
      <td className="ds-num">{inteiro(l.servicos)}</td>
      <td className="ds-num">{euros(l.receita)}</td>
      <td className="ds-num">{euros(l.margem)}</td>
      <td className="ds-num">
        <b>{vezes(l.margem, l.custo)}</b>
      </td>
    </>
  );
}

export default async function RetornoPagina({ searchParams }: { searchParams: Promise<{ periodo?: string; campanha?: string }> }) {
  const sp = await searchParams;
  const periodo = lerPeriodo(sp.periodo, 'LAST_90_DAYS');
  const campanha = sp.campanha || undefined;
  const i = intervalo(periodo, hojeNaConta());
  const [r, n, estado, ha] = await Promise.all([retornoDoPeriodo(i, campanha), nomes(), estadoNegocio(), haLeads()]);
  // O segredo só o worker o tem: a app sabe que o retorno está ligado por já ter corrido.
  const ligado = !!configLeads() || !!estado?.ultimaOk;
  const palavras = await palavrasPorId(r.porPalavra.slice(0, LIMITE_PALAVRAS).map((l) => l.id));
  const t = r.total;

  return (
    <>
      <Periodos base="/retorno" actual={periodo} params={{ campanha }} />
      <FiltroCampanha base="/retorno" periodo={periodo} campanhas={listaCampanhas(n)} campanha={campanha} />

      {!ligado && (
        <p className="ds-note ds-note--warn">
          O retorno ainda não está ligado: falta o <code>GADS_LEADS_TOKEN</code>, o segredo da lista das leads do dashboard de leads (o mesmo valor nos
          dois <code>.env</code>; ver deploy/comgo/LEIA-ME.md).
        </p>
      )}
      {estado?.erro && <p className="ds-erro">A última actualização falhou: {estado.erro}</p>}

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Do clique ao cliente · {PERIODOS[periodo]} ({diaCurto(i.de)} a {diaCurto(i.ate)})
        </h2>
        {!ha ? (
          <p className="ds-note">Ainda não há leads. O worker vai buscá-las ao dashboard de leads de 6 em 6 horas, quando o retorno estiver ligado.</p>
        ) : (
          <>
            <p className="ds-stats">
              <span className="ds-stat">Custo <b>{euros(t.custo)}</b></span>
              <span className="ds-stat">Cliques <b>{inteiro(t.cliques)}</b></span>
              <span className="ds-stat">Leads <b>{inteiro(t.leads)}</b></span>
              <span className="ds-stat">Clientes <b>{inteiro(t.clientes)}</b></span>
              <span className="ds-stat">Novos <b>{inteiro(t.novos)}</b></span>
              <span className="ds-stat">Custo por cliente novo <b>{porCada(t.custo, t.novos)}</b></span>
            </p>
            <p className="ds-stats">
              <span className="ds-stat">Serviços <b>{inteiro(t.servicos)}</b></span>
              <span className="ds-stat">Receita <b>{euros(t.receita)}</b></span>
              <span className="ds-stat">Margem <b>{euros(t.margem)}</b></span>
              <span className="ds-stat">Margem dos novos <b>{euros(t.margemNovos)}</b></span>
              <span className="ds-stat">Margem por euro gasto <b>{vezes(t.margem, t.custo)}</b></span>
            </p>
            <p className="ds-note">
              {inteiro(t.leads)} leads com gclid no período; {inteiro(t.comClique)} ligadas a um clique da Google
              {t.leads > t.comClique ? ' (as outras têm o clique há mais de 90 dias, ou vêm de fora da Pesquisa: contam no total, não nas linhas)' : ''}.
              {estado?.ultimaOk ? ' Actualizado ' + haQuanto(estado.ultimaOk) + '.' : ''}
            </p>
          </>
        )}
      </div>

      {ha && (
        <>
          <div className="ds-card">
            <h2 className="ds-card-title">
              <span className="ds-dot" />
              Por campanha
            </h2>
            <div className="ds-scroll">
              <table className="ds-table">
                <thead>
                  <Colunas primeira="Campanha" />
                </thead>
                <tbody>
                  {r.porCampanha.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <span className="ds-nr">{n.campanhas.get(l.id)?.nome ?? 'Campanha ' + l.id}</span>
                      </td>
                      <Numeros l={l} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ds-card">
            <h2 className="ds-card-title">
              <span className="ds-dot" />
              Por palavra-chave
            </h2>
            <div className="ds-scroll">
              <table className="ds-table">
                <thead>
                  <Colunas primeira="Palavra-chave" />
                </thead>
                <tbody>
                  {r.porPalavra.slice(0, LIMITE_PALAVRAS).map((l) => {
                    const p = palavras.get(l.id);
                    return (
                      <tr key={l.id}>
                        <td>
                          <span className="ds-nr">{p ? comCorrespondencia(p.texto, p.correspondencia) : 'Palavra ' + l.id}</span>
                          <div className="gc-sub">
                            {p ? [campanha ? null : n.campanhas.get(p.campanha)?.nome, n.grupos.get(p.grupo)?.nome].filter(Boolean).join(' · ') : 'já não existe'}
                          </div>
                        </td>
                        <Numeros l={l} />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {r.porPalavra.length > LIMITE_PALAVRAS && (
              <p className="ds-note">Mostram-se as {LIMITE_PALAVRAS} que gastaram mais, de {inteiro(r.porPalavra.length)}.</p>
            )}
          </div>
        </>
      )}

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" style={{ background: 'var(--ds-muted)' }} />
          Como se conta
        </h2>
        <ul className="gc-lista-simples">
          <li>As leads são as do dashboard de leads com gclid (as mesmas que vão para a Google no CSV), contadas no dia da lead.</li>
          <li>O clique de cada gclid diz a campanha e a palavra-chave. A Google não diz o termo de pesquisa de cada clique: por termo não há retorno.</li>
          <li>
            O cliente é o utilizador da Yourbox com o telefone (ou, sem ele, o email) da lead. Contam os serviços feitos depois da lead, até {HORIZONTE_DIAS}{' '}
            dias, executados ou cancelados com preço. Com várias leads do mesmo cliente, cada serviço vai para a última antes dele.
          </li>
          <li>
            &laquo;Novos&raquo; são os que ainda não tinham conta na Yourbox: um cliente antigo que volta pelo anúncio conta nos clientes, não nos novos.
          </li>
          <li>
            A margem é o preço menos o do estafeta, só nos serviços que o têm
            {t.servicosSemCusto ? ' (' + inteiro(t.servicosSemCusto) + ' serviços do período sem ele: contam na receita, não na margem)' : ''}.
          </li>
          <li>As leads recentes ainda não tiveram tempo de dar serviços: o retorno de um mês só se vê bem uns meses depois.</li>
          <li>A vermelho, o custo das linhas que gastaram 50 € ou mais sem nenhum cliente.</li>
        </ul>
      </div>
    </>
  );
}
