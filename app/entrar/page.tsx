// Entrar: com o email e a password da Yourbox (só administradores), ou a partir do backoffice (link com senha
// assinada, /api/auth/entrada), que volta para aqui com ?erro= quando a senha não serve.

import { redirect } from 'next/navigation';
import { adminActual } from '@/lib/auth/pedido';
import Logo from '../_casca/Logo';
import FormEntrar from './FormEntrar';

export const metadata = { title: 'Entrar' };
export const dynamic = 'force-dynamic';

const ERROS: Record<string, string> = {
  expirada: 'O link do backoffice expirou (vale 60 segundos). Volte a carregar no link da Yourbox, ou entre aqui.',
  usada: 'Esse link do backoffice já foi usado. Volte a carregar no link da Yourbox, ou entre aqui.',
  invalida: 'O link do backoffice não é válido. Entre com o email e a password da Yourbox.',
  recusado: 'Esta app é só para os administradores da Yourbox.',
  indisponivel: 'A entrada pelo backoffice ainda não está configurada (falta ENTRADA_SEGREDO). Entre aqui.',
  servidor: 'Não foi possível confirmar a entrada agora. Tente de novo dentro de momentos.',
};

export default async function PaginaEntrar({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  if (await adminActual().catch(() => null)) redirect('/');
  const { erro } = await searchParams;
  return (
    <main className="gc-entrar">
      <div className="ds-card">
        <div className="gc-entrar-logo">
          <Logo />
        </div>
        <p className="gc-entrar-sub">Google Ads</p>
        {erro && ERROS[erro] && <p className="ds-note ds-note--warn">{ERROS[erro]}</p>}
        <FormEntrar />
      </div>
    </main>
  );
}
