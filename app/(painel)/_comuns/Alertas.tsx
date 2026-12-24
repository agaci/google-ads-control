// Os alertas abertos da vigia (lib/vigia), no topo das páginas. Componente do servidor: lê da yb_gads.

import Link from 'next/link';
import type { DocAlerta } from '@/lib/vigia/vigiar';
import { haQuanto } from '@/lib/tempo';

export function ListaAlertas({ alertas, comLink = false }: { alertas: DocAlerta[]; comLink?: boolean }) {
  if (!alertas.length) return null;
  return (
    <div className="ds-card gc-alertas">
      <h2 className="ds-card-title">
        <span className="ds-dot" style={{ background: 'var(--ds-danger)' }} />
        {alertas.length === 1 ? 'Um alerta aberto' : alertas.length + ' alertas abertos'}
      </h2>
      <ul className="gc-alertas-lista">
        {alertas.map((a) => (
          <li key={a.chave} className={'gc-alerta gc-alerta--' + a.nivel}>
            <span className={'ds-tag ' + (a.nivel === 'critico' ? 'ds-tag--danger' : 'ds-tag--warn')}>{a.nivel === 'critico' ? 'Crítico' : 'Aviso'}</span>
            <div>
              <b>{a.titulo}</b>
              <p>{a.texto}</p>
              <small>Aberto {haQuanto(a.abertoEm)}</small>
            </div>
          </li>
        ))}
      </ul>
      {comLink && (
        <p className="ds-note">
          Pormenores em <Link href="/alertas">Alertas</Link> e em <Link href="/conversoes">Conversões</Link>.
        </p>
      )}
    </div>
  );
}
