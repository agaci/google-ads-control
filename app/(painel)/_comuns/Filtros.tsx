// Os filtros das páginas da conta: os períodos (links) e, num formulário GET sem JavaScript, a campanha e o resto.
// Componente do servidor.

import Link from 'next/link';
import { PERIODOS, type Periodo } from '@/lib/gads/campanhas';
import type { DocCampanha } from '@/lib/sync/consultas';

type Params = Record<string, string | undefined>;

function url(base: string, p: Params): string {
  const q = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => !!e[1]));
  const s = q.toString();
  return base + (s ? '?' + s : '');
}

export function Periodos({ base, actual, params = {}, so }: { base: string; actual: Periodo; params?: Params; so?: Periodo[] }) {
  const lista = so ?? (Object.keys(PERIODOS) as Periodo[]);
  return (
    <div className="gc-filtros">
      {lista.map((k) => (
        <Link key={k} href={url(base, { ...params, periodo: k })} className={'ds-pill ds-pill--muted' + (k === actual ? ' is-activo' : '')}>
          {PERIODOS[k]}
        </Link>
      ))}
    </div>
  );
}

/** A campanha (e o que mais a página quiser), num GET: muda ao carregar em Ver. */
export function FiltroCampanha({
  base,
  periodo,
  campanhas,
  campanha,
  children,
}: {
  base: string;
  periodo: string;
  campanhas: DocCampanha[];
  campanha?: string;
  children?: React.ReactNode;
}) {
  return (
    <form method="get" action={base} className="gc-form-filtro">
      <input type="hidden" name="periodo" value={periodo} />
      <select name="campanha" defaultValue={campanha ?? ''} className="ds-select">
        <option value="">Todas as campanhas</option>
        {campanhas.map((c) => (
          <option key={c._id} value={c._id}>
            {c.nome}
            {c.estado !== 'ENABLED' ? ' (em pausa)' : ''}
          </option>
        ))}
      </select>
      {children}
      <button type="submit" className="ds-btn ds-btn--ghost">
        Ver
      </button>
    </form>
  );
}
