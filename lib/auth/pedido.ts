// O administrador do pedido actual, para as páginas (server components) e para as rotas da API.

import { cookies } from 'next/headers';
import { adminDaSessao, COOKIE_SESSAO } from './sessoes';
import type { Admin } from './utilizadores';

export async function adminActual(): Promise<Admin | null> {
  return adminDaSessao((await cookies()).get(COOKIE_SESSAO)?.value);
}
