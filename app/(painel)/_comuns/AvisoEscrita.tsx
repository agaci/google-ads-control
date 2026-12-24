// Se as alterações (fase 2) estão ligadas nesta conta, e porquê. Componente do servidor.

import type { EstadoEscrita } from '@/lib/escrita/guarda';

export function AvisoEscrita({ e }: { e: EstadoEscrita }) {
  if (e.ligada && e.teste) return <p className="ds-note gc-aviso-escrita">Conta de teste da Google: as alterações feitas aqui não tocam na conta real.</p>;
  if (e.ligada) return <p className="ds-note ds-note--warn gc-aviso-escrita">As alterações estão ligadas na conta REAL. Cada uma pede pré-visualização e confirmação.</p>;
  return <p className="ds-note gc-aviso-escrita">Alterações desligadas: {e.motivo}</p>;
}
