// O cartão do envio dos clientes à Google (fase 5, docs/fase5-valor.md): o modo, a última volta, os pedidos e o que a
// Google aceitou e recusou. Componente do servidor: lê da nossa BD.

import { comPrazo, dbGads } from '@/lib/db';
import { euros, inteiro } from '@/lib/formato';
import { estadoConversoes, pedidosRecentes } from '@/lib/conversoes/enviar';
import { haQuanto, quando } from '@/lib/tempo';

const ESTADO: Record<string, [string, string]> = {
  enviado: ['enviado, à espera da Google', 'ds-tag--muted'],
  PROCESSING: ['a processar', 'ds-tag--muted'],
  SUCCESS: ['aceite', 'ds-tag--ok'],
  PARTIAL_SUCCESS: ['aceite em parte', 'ds-tag--warn'],
  FAILED: ['recusado', 'ds-tag--danger'],
  REQUEST_STATUS_UNKNOWN: ['por saber', 'ds-tag--muted'],
};

export default async function Clientes() {
  const [e, pedidos, totais] = await Promise.all([
    estadoConversoes(),
    pedidosRecentes(10),
    dbGads().then((db) =>
      db
        .collection('conversoesEnviadas')
        .aggregate<{ n: number; valor: number; recusadas: number }>(
          [{ $group: { _id: null, n: { $sum: 1 }, valor: { $sum: '$valor' }, recusadas: { $sum: { $cond: [{ $ifNull: ['$recusada', false] }, 1, 0] } } } }],
          comPrazo(),
        )
        .toArray(),
    ),
  ]);
  const t = totais[0] ?? { n: 0, valor: 0, recusadas: 0 };
  return (
    <div className="ds-card">
      <h2 className="ds-card-title">
        <span className="ds-dot" />
        Os clientes enviados à Google (Cliente Yourbox)
      </h2>
      {!e ? (
        <p className="ds-note">
          Ainda não correu. O worker manda os clientes novos, com a margem, depois de cada volta do retorno, quando tiver o CONVERSOES_CLIENTE_ACCAO
          (docs/fase5-valor.md).
        </p>
      ) : (
        <>
          <p className="ds-stats">
            <span className="ds-stat">
              Modo{' '}
              {e.ultima?.modo === 'envio' ? <span className="ds-tag ds-tag--ok">a enviar</span> : <span className="ds-tag ds-tag--warn">ensaio (só a pré-visualização)</span>}
            </span>
            <span className="ds-stat">Última volta <b>{haQuanto(e.ultimaTentativa)}</b></span>
            {e.ultima && (
              <span className="ds-stat">
                Nela <b>{inteiro(e.ultima.novas)}</b> clientes novos e <b>{inteiro(e.ultima.ajustes)}</b> ajustes ({euros(e.ultima.valor)})
              </span>
            )}
            <span className="ds-stat">Enviados até hoje <b>{inteiro(t.n)}</b> ({euros(t.valor)})</span>
            {t.recusadas > 0 && <span className="ds-stat gc-mau">Recusados <b className="gc-mau">{inteiro(t.recusadas)}</b></span>}
          </p>
          {e.erro && <p className="ds-note ds-note--warn">A última volta falhou: {e.erro}</p>}
          {pedidos.length > 0 && (
            <div className="ds-scroll">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Enviado em</th>
                    <th>Conversões</th>
                    <th>Valor</th>
                    <th>Estado na Google</th>
                  </tr>
                </thead>
                <tbody>
                  {pedidos.map((p) => {
                    const [nome, classe] = ESTADO[p.estado] ?? [p.estado, 'ds-tag--muted'];
                    const novas = p.eventos.filter((x) => x.tipo === 'nova').length;
                    return (
                      <tr key={p._id}>
                        <td>{quando(p.em)}</td>
                        <td>
                          {novas} novas, {p.eventos.length - novas} ajustes
                        </td>
                        <td>{euros(p.eventos.reduce((a, x) => a + x.valor, 0))}</td>
                        <td>
                          <span className={'ds-tag ' + classe}>{nome}</span>
                          {p.erros && p.erros.length > 0 && <div className="gc-sub">{p.erros.map((x) => x.n + ' ' + x.motivo).join(', ')}</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="ds-note">
            Só os clientes novos (que não o eram antes da lead), com a margem dos serviços desde a lead. O valor sobe enquanto o cliente fizer
            serviços, até 90 dias depois do clique. A acção é secundária: não entra na licitação nem na coluna Conversões; vê-se em Todas as conv.
            do Google Ads.
          </p>
        </>
      )}
    </div>
  );
}
