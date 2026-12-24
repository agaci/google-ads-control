// Ligação à Google: o diagnóstico passo a passo da fase 0 (docs/fase0-acessos.md).

import { diagnosticar } from '@/lib/gads/diagnostico';

export const metadata = { title: 'Ligação à Google' };

export default async function Ligacao() {
  const d = await diagnosticar();
  const tudoOk = d.passos.length === 4 && d.passos.every((p) => p.ok);

  return (
    <div className="ds-grid">
      <div className="ds-col-8">
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" style={tudoOk ? undefined : { background: '#f0ad4e' }} />
            {tudoOk ? 'Ligado à conta Google Ads' : 'Ligação por completar'}
          </h2>
          <ol className="gc-passos">
            {d.passos.map((p) => (
              <li key={p.nome}>
                <span className={'gc-sinal ' + (p.ok ? 'gc-sinal--ok' : 'gc-sinal--erro')}>{p.ok ? '✓' : '!'}</span>
                <b>{p.nome}</b>
                <span className="gc-detalhe">{p.detalhe}</span>
                {p.ajuda && <span className="gc-ajuda ds-note ds-note--warn">{p.ajuda}</span>}
              </li>
            ))}
          </ol>
          {d.conta?.teste && <p className="ds-note ds-note--warn">Esta é uma conta de teste da Google, não a conta real.</p>}
        </div>
      </div>
      <div className="ds-col-4">
        <div className="ds-card">
          <h2 className="ds-card-title">
            <span className="ds-dot" />
            Sobre o acesso
          </h2>
          <p className="ds-kv">
            Versão da API: <b>{d.versao}</b>
          </p>
          <p className="ds-note">
            O nível de acesso é o do projecto Google Cloud da conta de serviço. No Explorer há 2 880 operações por 24 horas (cada
            consulta conta uma). O Planeador de Palavras-chave e a faturação só ficam disponíveis no nível Basic.
          </p>
          <p className="ds-note">Abrir esta página gasta uma operação.</p>
        </div>
      </div>
    </div>
  );
}
