'use client';

// A casca do painel: menu lateral (escuro, como o backoffice da Yourbox) e barra de topo.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icone } from './icones';
import Logo from './Logo';
import { MENU } from './menu';

export type DadosCasca = { nome: string; email: string; urlYourbox: string; versao: string };

function tituloDe(caminho: string): string {
  for (const g of MENU) for (const i of g.itens) if (i.href === caminho) return i.titulo;
  return 'Google Ads';
}

export default function Casca({ dados, children }: { dados: DadosCasca; children: React.ReactNode }) {
  const caminho = usePathname();
  const [menuAberto, setMenuAberto] = useState(false);
  const [aSair, setASair] = useState(false);

  // No telemóvel, mudar de página fecha o menu.
  useEffect(() => setMenuAberto(false), [caminho]);

  async function sair() {
    setASair(true);
    await fetch('/api/auth/sair', { method: 'POST' }).catch(() => null);
    window.location.href = '/entrar';
  }

  return (
    <div className={'gc-casca' + (menuAberto ? ' is-menu-aberto' : '')}>
      <aside className="gc-menu">
        <div className="gc-menu-logo">
          <a href={dados.urlYourbox + '/backoffice'} title="Voltar ao backoffice da Yourbox">
            <Logo />
          </a>
          <span className="gc-menu-app">Google Ads</span>
        </div>
        <nav>
          <ul className="gc-nav">
            {MENU.map((g) => (
              <li key={g.titulo}>
                <div className="gc-nav-titulo">{g.titulo}</div>
                <ul className="gc-nav-lista">
                  {g.itens.map((i) => (
                    <li key={i.titulo}>
                      {i.href ? (
                        <Link href={i.href} className={caminho === i.href ? 'is-activo' : undefined}>
                          <Icone nome={i.icone} />
                          {i.titulo}
                        </Link>
                      ) : (
                        <a className="is-futuro" aria-disabled="true" title={'Chega na fase ' + i.fase}>
                          <Icone nome={i.icone} />
                          {i.titulo}
                          <span className="gc-fase">fase {i.fase}</span>
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </nav>
        <div className="gc-menu-pe">
          <a href={dados.urlYourbox + '/backoffice'}>← Backoffice da Yourbox</a>
          <div style={{ marginTop: 6, color: 'var(--gc-menu-fraco)' }}>{dados.versao}</div>
        </div>
      </aside>
      <div className="gc-fundo-menu" onClick={() => setMenuAberto(false)} />

      <header className="gc-topo">
        <button className="gc-hdrbtn gc-abrir-menu" type="button" title="Menu" onClick={() => setMenuAberto((v) => !v)}>
          <Icone nome="menu" />
        </button>
        <h1>{tituloDe(caminho)}</h1>
        <div className="gc-topo-dir">
          <div className="gc-quem">
            <b>{dados.nome}</b>
            <span>{dados.email}</span>
          </div>
          <button className="gc-hdrbtn" type="button" title="Sair" onClick={sair} disabled={aSair}>
            <Icone nome="sair" />
          </button>
        </div>
      </header>

      <main className="gc-conteudo">{children}</main>
    </div>
  );
}
