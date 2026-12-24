'use client';

import { useState } from 'react';

export default function FormEntrar() {
  const [aEnviar, setAEnviar] = useState(false);
  const [erro, setErro] = useState('');

  async function enviar(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const dados = new FormData(ev.currentTarget);
    setAEnviar(true);
    setErro('');
    try {
      const r = await fetch('/api/auth/entrar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: dados.get('email'), password: dados.get('password') }),
      });
      if (r.ok) {
        window.location.href = '/';
        return;
      }
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      setErro(j.error ?? 'Não foi possível entrar.');
    } catch {
      setErro('Sem ligação ao servidor. Tente de novo.');
    }
    setAEnviar(false);
  }

  return (
    <form onSubmit={enviar}>
      <label className="ds-label" htmlFor="email">
        Email
      </label>
      <input className="ds-input" id="email" name="email" type="email" autoComplete="username" required autoFocus />
      <label className="ds-label" htmlFor="password">
        Password
      </label>
      <input className="ds-input" id="password" name="password" type="password" autoComplete="current-password" required />
      {erro && <p className="ds-erro">{erro}</p>}
      <div className="ds-actions">
        <button className="ds-btn ds-btn--save ds-btn--block" type="submit" disabled={aEnviar}>
          {aEnviar ? 'A entrar…' : 'Entrar'}
        </button>
      </div>
      <p className="ds-note">As mesmas credenciais da plataforma Yourbox. Só para administradores.</p>
    </form>
  );
}
