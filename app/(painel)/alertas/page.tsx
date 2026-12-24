// Alertas: os que estão abertos, os que se fecharam (e quanto tempo duraram) e o que a vigia procura. Lê da nossa BD.

import Link from 'next/link';
import { ListaAlertas } from '../_comuns/Alertas';
import { lerConfig, ultimosEnvios } from '@/lib/avisos/servidor';
import { dbGads } from '@/lib/db';
import { haQuanto, quando } from '@/lib/tempo';
import { alertasAbertos, alertasRecentes, type DocAlerta } from '@/lib/vigia/vigiar';

export const metadata = { title: 'Alertas' };

function duracao(a: DocAlerta): string {
  const min = Math.round(((a.fechadoEm ?? new Date()).getTime() - a.abertoEm.getTime()) / 60_000);
  if (min < 60) return min + ' min';
  const h = Math.round(min / 60);
  return h < 48 ? h + ' h' : Math.round(h / 24) + ' dias';
}

export default async function Alertas() {
  const [abertos, fechados, config, envios, vigia] = await Promise.all([
    alertasAbertos(),
    alertasRecentes(90, 200),
    lerConfig(),
    ultimosEnvios(1),
    dbGads().then((db) => db.collection<{ _id: string; ultima?: Date }>('estado').findOne({ _id: 'vigia' }, { maxTimeMS: 10_000 })),
  ]);
  const v = config.vigia;
  const canais = [
    config.emails.length ? config.emails.length + (config.emails.length === 1 ? ' pessoa por email' : ' pessoas por email') : '',
    config.push ? 'push nos browsers activados' : '',
  ].filter(Boolean);
  const quemRecebe = !config.ligado ? 'o envio está desligado' : canais.length ? canais.join(' e ') : 'ninguém escolhido';

  return (
    <>
      {abertos.length ? (
        <ListaAlertas alertas={abertos} />
      ) : (
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" />
            Nenhum alerta aberto
          </h2>
          <p className="ds-note">A vigia correu {haQuanto(vigia?.ultima)} e não encontrou problemas.</p>
        </div>
      )}

      <div className="ds-grid">
        <div className="ds-col-8">
          <div className="ds-card">
            <h2 className="ds-card-title">
              <span className="ds-dot" style={{ background: 'var(--ds-muted)' }} />
              Fechados nos últimos 90 dias ({fechados.length})
            </h2>
            {fechados.length === 0 ? (
              <p className="ds-note">Nenhum.</p>
            ) : (
              <div className="ds-scroll">
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th>Alerta</th>
                      <th>Aberto</th>
                      <th>Durou</th>
                      <th>Avisado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fechados.map((a) => (
                      <tr key={String(a._id)}>
                        <td>
                          <span className={'ds-tag ' + (a.nivel === 'critico' ? 'ds-tag--danger' : 'ds-tag--warn')} style={{ marginRight: 8 }}>
                            {a.nivel === 'critico' ? 'Crítico' : 'Aviso'}
                          </span>
                          {a.titulo}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{quando(a.abertoEm)}</td>
                        <td>{duracao(a)}</td>
                        <td>{a.avisadoEm ? 'sim' : 'não'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
        <div className="ds-col-4">
          <div className="ds-card">
            <h2 className="ds-card-title">
              <span className="ds-dot" />O que a vigia procura
            </h2>
            <ul className="gc-lista-simples">
              <li>
                Dias úteis com cliques e sem conversões, ou abaixo de {Math.round(v.quedaTaxa * 100)} % do habitual (só os dias com {v.minCliques}{' '}
                cliques ou mais).
              </li>
              <li>A Google sem carregar conversões há mais de {v.horasSemCarregamento} h, ou a rejeitá-las.</li>
              <li>Nenhuma acção de conversão a contar para as Conversões.</li>
              <li>A Programação sem ir buscar o CSV ao dashboard de leads há mais de {v.horasSemPedidoCsv} h, ou com erro.</li>
              <li>Anúncios activos reprovados, e campanhas limitadas pelo orçamento.</li>
              <li>A sincronização com a Google parada há mais de {v.horasSemSync} h.</li>
            </ul>
            <p className="ds-note">
              Corre de 15 em 15 min. Avisa: {quemRecebe}.{envios[0] ? ' Último envio ' + haQuanto(envios[0].em) + '.' : ''} Muda-se em{' '}
              <Link href="/definicoes">Definições</Link>; os pormenores das conversões estão em <Link href="/conversoes">Conversões</Link>.
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
