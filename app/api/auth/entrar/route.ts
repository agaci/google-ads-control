// POST /api/auth/entrar { email, password }: login directo com as credenciais da Yourbox (só administradores).

import { cookies } from 'next/headers';
import { HASH_FICTICIO, passwordCerta } from '@/lib/auth/meteor';
import { bloqueado, falhou, limpar } from '@/lib/auth/limite';
import { abrirSessao, COOKIE_SESSAO, OPCOES_COOKIE } from '@/lib/auth/sessoes';
import { eAdminYourbox, porEmailComPassword } from '@/lib/auth/utilizadores';
import { erro, ipDoPedido, json, origemValida } from '@/lib/http';

const RECUSA = 'Email ou password errados, ou a conta não é de um administrador da Yourbox.';

export async function POST(req: Request) {
  if (!origemValida(req)) return json(403, { error: 'Pedido recusado.' });
  try {
    const corpo = (await req.json().catch(() => ({}))) as { email?: unknown; password?: unknown };
    const email = typeof corpo.email === 'string' ? corpo.email.trim().toLowerCase() : '';
    const password = typeof corpo.password === 'string' ? corpo.password : '';
    if (!email || !password) return json(400, { error: 'Indique o email e a password.' });

    const ip = ipDoPedido(req);
    const chaves = ['ip:' + ip, 'email:' + email];
    if (chaves.some((c) => bloqueado(c))) return json(429, { error: 'Demasiadas tentativas. Espere 15 minutos.' });

    const u = await porEmailComPassword(email);
    const certa = await passwordCerta(password, u?.services?.password?.bcrypt ?? HASH_FICTICIO);
    // A mesma resposta para password errada e para quem não é administrador: não diz quem tem conta.
    if (!u || !certa || !eAdminYourbox(u)) {
      chaves.forEach((c) => falhou(c));
      return json(401, { error: RECUSA });
    }
    chaves.forEach(limpar);

    const token = await abrirSessao(u._id, 'password', ip);
    (await cookies()).set(COOKIE_SESSAO, token, OPCOES_COOKIE);
    return json(200, { ok: true });
  } catch (e) {
    return erro('auth/entrar', e);
  }
}
