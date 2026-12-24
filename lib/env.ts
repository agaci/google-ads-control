// Configuração lida do ambiente (.env.local em desenvolvimento; o compose em deploy/comgo na produção).

const HOSTS_LOCAIS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Hosts de um URL mongodb:// (sem credenciais nem porta). mongodb+srv nunca é local. */
export function hostsDoMongoUrl(url: string): string[] {
  const m = /^mongodb(\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/.exec(url);
  if (!m) throw new Error('MONGO_URL inválido: tem de começar por mongodb:// ou mongodb+srv://');
  if (m[1]) return ['(srv) ' + m[2]];
  return m[2].split(',').map((h) => (h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.split(':')[0]));
}

/**
 * Regra herdada da yourbox-next: em desenvolvimento nunca se liga à BD de produção. A app recusa qualquer host que não
 * seja deste PC, salvo PERMITIR_BD_REMOTA=sim (só no compose do servidor).
 */
export function verificarBdLocal(url: string, permitirRemota: string | undefined): void {
  if (permitirRemota === 'sim') return;
  const remotos = hostsDoMongoUrl(url).filter((h) => !HOSTS_LOCAIS.has(h));
  if (remotos.length) {
    throw new Error(
      'MONGO_URL aponta para fora deste PC (' + remotos.join(', ') + '). ' +
        'Em desenvolvimento usa-se o Mongo 4.4 local da yourbox-next (porta 27018).',
    );
  }
}

export function mongoUrl(): string {
  const url = process.env.MONGO_URL;
  if (!url) throw new Error('Falta MONGO_URL (ver .env.example)');
  verificarBdLocal(url, process.env.PERMITIR_BD_REMOTA);
  return url;
}

/** O endereço público desta app. Por trás do túnel da Cloudflare, o pedido traz o endereço interno do contentor. */
export function urlPublica(): string {
  const url = process.env.URL_APP;
  if (!url && process.env.NODE_ENV === 'production') throw new Error('Falta URL_APP: os redireccionamentos iam para localhost');
  return (url || 'http://localhost:3400').replace(/\/+$/, '');
}

/** O backoffice da Yourbox (o link "Voltar à Yourbox" da casca). */
export function urlYourbox(): string {
  return (process.env.URL_YOURBOX || 'http://localhost:3100').replace(/\/+$/, '');
}
