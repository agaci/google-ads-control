// Conversões: a vigia da importação (lib/vigia). Junta o que a Google diz dos carregamentos, os cliques e as
// conversões de cada dia e os pedidos da Google ao CSV do dashboard de leads. Lê só da nossa BD (e, para os pedidos,
// do registo do dashboard de leads): não gasta quota.

import { ListaAlertas } from '../_comuns/Alertas';
import Clientes from './Clientes';
import { NOMES } from '@/lib/gads/campanhas';
import { euros, inteiro, pct, umaCasa } from '@/lib/formato';
import type { DocAccao, ResumoCarregamentos } from '@/lib/sync/consultas';
import { dbGads } from '@/lib/db';
import { estadoSync } from '@/lib/sync/sincronizar';
import { diaCurto, diaDaSemana, diaLisboa, haQuanto, nomeDoDia, quando, somarDias } from '@/lib/tempo';
import { accoesQueContam, CONFIG_VIGIA, diaFechado } from '@/lib/vigia/regras';
import { accoesGuardadas, alertasAbertos, alertasRecentes, diasDaConta, pedidosDaProgramacao } from '@/lib/vigia/vigiar';

export const metadata = { title: 'Conversões' };

const tagEstado = (e: string) => {
  const classe = e === 'EXCELLENT' || e === 'GOOD' ? 'ds-tag--ok' : e === 'NEEDS_ATTENTION' || e === 'NO_RECENT_UPLOAD' ? 'ds-tag--danger' : 'ds-tag--muted';
  return <span className={'ds-tag ' + classe}>{NOMES[e] ?? (e || '—')}</span>;
};

function Carregamentos({ r }: { r: ResumoCarregamentos }) {
  const dias = r.dias.slice(-10).reverse();
  return (
    <div className="gc-bloco">
      <p className="ds-stats">
        <span className="ds-stat">Por <b>{NOMES[r.cliente] ?? r.cliente}</b></span>
        <span className="ds-stat">Diagnóstico {tagEstado(r.estado)}</span>
        <span className="ds-stat">
          Último carregamento <b>{r.ultimo ? diaCurto(r.ultimo.slice(0, 10)) + ' ' + r.ultimo.slice(11, 16) : '—'}</b> ({haQuanto(r.ultimoEm)})
        </span>
        <span className="ds-stat">Aceites (7 dias) <b>{inteiro(r.sucesso)}</b> de {inteiro(r.total)}</span>
        {r.pendentes > 0 && <span className="ds-stat">Pendentes <b>{inteiro(r.pendentes)}</b></span>}
      </p>
      {r.alertas.length > 0 && (
        <p className="ds-note ds-note--warn">Erros: {r.alertas.map((a) => a.erro + ' (' + umaCasa(a.pct * 100) + ' %)').join('; ')}</p>
      )}
      {dias.length > 0 && (
        <div className="ds-scroll">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Carregado em</th>
                <th className="ds-num">Aceites</th>
                <th className="ds-num">Rejeitadas</th>
                <th className="ds-num">Pendentes</th>
              </tr>
            </thead>
            <tbody>
              {dias.map((d) => (
                <tr key={d.dia}>
                  <td>
                    {nomeDoDia(d.dia)} {diaCurto(d.dia)} <span className="gc-sub-inline">{d.hora}</span>
                  </td>
                  <td className="ds-num">{inteiro(d.sucesso)}</td>
                  <td className="ds-num">{d.falhados ? <b className="gc-mau">{inteiro(d.falhados)}</b> : 0}</td>
                  <td className="ds-num">{inteiro(d.pendentes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Accao({ a }: { a: DocAccao }) {
  return (
    <div className="ds-card">
      <h2 className="ds-card-title">
        <span className="ds-dot" />
        {a.nome}
      </h2>
      <p className="ds-stats">
        <span className="ds-stat">Tipo <b>{NOMES[a.tipo] ?? a.tipo}</b></span>
        <span className="ds-stat">Estado <b>{NOMES[a.estado] ?? a.estado}</b></span>
        <span className="ds-stat">{a.primaria ? 'Principal' : 'Secundária'}, conta nas Conversões</span>
      </p>
      {a.carregamentos.length ? (
        a.carregamentos.map((r) => <Carregamentos key={r.cliente} r={r} />)
      ) : a.tipo.startsWith('UPLOAD') ? (
        <p className="ds-note ds-note--warn">A Google não tem diagnóstico de carregamentos para esta acção.</p>
      ) : null}
      <p className="ds-note">
        O resumo dos carregamentos da Google actualiza-se com quase um dia de atraso: o carregamento de hoje (03:30) costuma só aparecer
        amanhã. Para saber se as conversões de ontem entraram, veja a tabela dos dias.
      </p>
    </div>
  );
}

export default async function Conversoes() {
  const agora = new Date();
  const hoje = diaLisboa(agora);
  const [abertos, recentes, accoes, dias, sync, vigia] = await Promise.all([
    alertasAbertos(),
    alertasRecentes(),
    accoesGuardadas(),
    diasDaConta(somarDias(hoje, -13)),
    estadoSync(),
    dbGads().then((db) => db.collection<{ _id: string; ultima?: Date }>('estado').findOne({ _id: 'vigia' }, { maxTimeMS: 10_000 })),
  ]);
  let pedidos: Awaited<ReturnType<typeof pedidosDaProgramacao>> = null;
  let erroPedidos: string | null = null;
  try {
    pedidos = await pedidosDaProgramacao(new Date(agora.getTime() - 10 * 86_400_000));
  } catch (e) {
    erroPedidos = e instanceof Error ? e.message : String(e);
  }
  const contam = accoesQueContam(accoes);
  const outras = accoes.filter((a) => !contam.includes(a));

  return (
    <>
      {abertos.length ? (
        <ListaAlertas alertas={abertos} />
      ) : (
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" />
            Sem alertas
          </h2>
          <p className="ds-note">
            A vigia correu {haQuanto(vigia?.ultima)} e não encontrou problemas. Os dados da Google são de {haQuanto(sync?.ultimaOk)}.
          </p>
        </div>
      )}

      {contam.map((a) => (
        <Accao key={a._id} a={a} />
      ))}

      <Clientes />

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />
          Cliques e conversões por dia
        </h2>
        <div className="ds-scroll">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Dia</th>
                <th className="ds-num">Cliques</th>
                <th className="ds-num">Custo</th>
                <th className="ds-num" title="No dia do clique: a coluna Conversões do Google Ads, a que a licitação usa">
                  Conversões
                </th>
                <th className="ds-num" title="No dia em que a lead aconteceu">
                  Pelo dia da lead
                </th>
                <th className="ds-num">Taxa</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...dias].reverse().map((d) => {
                const fimDeSemana = diaDaSemana(d.data) % 6 === 0;
                const fechado = diaFechado(d.data, agora);
                const zero = fechado && d.cliques >= CONFIG_VIGIA.minCliques && d.conversoes === 0;
                return (
                  <tr key={d.data} className={fimDeSemana ? 'gc-fraco' : undefined}>
                    <td>
                      {nomeDoDia(d.data)} {diaCurto(d.data)}
                    </td>
                    <td className="ds-num">{inteiro(d.cliques)}</td>
                    <td className="ds-num">{euros(d.custo)}</td>
                    <td className="ds-num">{zero ? <b className="gc-mau">0</b> : umaCasa(d.conversoes)}</td>
                    <td className="ds-num">{umaCasa(d.conversoesPorData)}</td>
                    <td className="ds-num">{pct(d.conversoes, d.cliques)}</td>
                    <td>
                      {d.data === hoje ? (
                        <span className="ds-tag ds-tag--muted">A decorrer</span>
                      ) : !fechado ? (
                        <span className="ds-tag ds-tag--muted">Por carregar</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="ds-note">
          As conversões de um dia só entram no dia seguinte, depois de a Google ir buscar o ficheiro, por volta das 03:30. Por isso a vigia só julga um
          dia a partir do meio-dia do dia seguinte, e só os dias com 20 cliques ou mais (os fins-de-semana ficam de fora).
        </p>
      </div>

      <div className="ds-card">
        <h2 className="ds-card-title">
          <span className="ds-dot" />O ficheiro do dashboard de leads
        </h2>
        {erroPedidos ? (
          <p className="ds-erro">Não deu para ler o registo do dashboard de leads: {erroPedidos}</p>
        ) : !pedidos ? (
          <p className="ds-note">
            Sem registos para ler: a colecção <code>conversionExportLog</code> do dashboard de leads está vazia nesta BD (na cópia local de
            desenvolvimento não existe). No servidor, a vigia confirma por aqui que a Google vai buscar o CSV todos os dias.
          </p>
        ) : pedidos.length === 0 ? (
          <p className="ds-erro">A Programação da Google não fez nenhum pedido nos últimos 10 dias.</p>
        ) : (
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Pedido em</th>
                  <th>Resposta</th>
                  <th className="ds-num">Linhas</th>
                </tr>
              </thead>
              <tbody>
                {pedidos.map((p) => (
                  <tr key={p.at.toISOString()}>
                    <td>{quando(p.at)}</td>
                    <td>{p.status === 200 ? <span className="ds-tag ds-tag--ok">200</span> : <span className="ds-tag ds-tag--danger">{p.status}</span>}</td>
                    <td className="ds-num">{p.rows ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="ds-note">
          Até à fase 3 é o dashboard de leads que envia as conversões (a Programação do Google Ads vai buscar o CSV). Esta app só vigia.
        </p>
      </div>

      {outras.length > 0 && (
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" style={{ background: 'var(--ds-muted)' }} />
            Outras acções de conversão (não contam)
          </h2>
          <div className="ds-scroll">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Acção</th>
                  <th>Tipo</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {outras.map((a) => (
                  <tr key={a._id}>
                    <td>{a.nome}</td>
                    <td>{NOMES[a.tipo] ?? a.tipo}</td>
                    <td>{NOMES[a.estado] ?? a.estado}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ds-note">Ficam fora da coluna Conversões: a licitação não as usa.</p>
        </div>
      )}

      {recentes.length > 0 && (
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" style={{ background: 'var(--ds-muted)' }} />
            Alertas fechados (14 dias)
          </h2>
          <ul className="gc-alertas-lista">
            {recentes.map((a) => (
              <li key={String(a._id)} className="gc-alerta">
                <span className="ds-tag ds-tag--muted">Fechado</span>
                <div>
                  <b>{a.titulo}</b>
                  <small>
                    De {quando(a.abertoEm)} a {quando(a.fechadoEm)}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
