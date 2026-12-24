// Todas as páginas do painel ficam dentro da casca, e só para administradores da Yourbox com sessão.

import { redirect } from 'next/navigation';
import { adminActual } from '@/lib/auth/pedido';
import { urlYourbox } from '@/lib/env';
import pacote from '@/package.json';
import Casca from '../_casca/Casca';

export const dynamic = 'force-dynamic';

export default async function LayoutPainel({ children }: { children: React.ReactNode }) {
  const admin = await adminActual();
  if (!admin) redirect('/entrar');
  return (
    <Casca dados={{ nome: admin.nome, email: admin.email, urlYourbox: urlYourbox(), versao: 'v' + pacote.version }}>
      {children}
    </Casca>
  );
}
