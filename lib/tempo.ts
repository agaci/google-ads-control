// Datas no fuso da conta Google Ads (Europe/Lisbon). A Google conta os dias (segments.date) e dá as horas dos
// carregamentos nesse fuso; o servidor corre em UTC. Os dias andam em texto, AAAA-MM-DD, como a Google os manda.

export const FUSO = 'Europe/Lisbon';

const FORMATO = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** Data e hora em Lisboa, `AAAA-MM-DD HH:mm:ss`. */
export function horaLisboa(d: Date): string {
  const p = Object.fromEntries(FORMATO.formatToParts(d).map((x) => [x.type, x.value]));
  const h = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day} ${h}:${p.minute}:${p.second}`;
}

/** O dia em Lisboa, `AAAA-MM-DD`. */
export function diaLisboa(d: Date): string {
  return horaLisboa(d).slice(0, 10);
}

/** Um dia mais n dias (n pode ser negativo). Ao meio-dia UTC, para nunca cair na mudança da hora. */
export function somarDias(dia: string, n: number): string {
  return new Date(Date.parse(dia + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
}

/** 0 = domingo … 6 = sábado. */
export function diaDaSemana(dia: string): number {
  return new Date(dia + 'T12:00:00Z').getUTCDay();
}

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const nomeDoDia = (dia: string) => SEMANA[diaDaSemana(dia)];

/** `AAAA-MM-DD` → `DD/MM`. */
export const diaCurto = (dia: string) => dia.slice(8, 10) + '/' + dia.slice(5, 7);

/**
 * Uma hora de Lisboa em texto (`AAAA-MM-DD HH:mm[:ss[.ffffff]]`, como a Google a dá) para um instante. Lê como UTC e
 * tira a diferença de Lisboa nesse instante (0 no inverno, 1 h no verão).
 */
export function deLisboa(texto: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?/.exec(texto);
  if (!m) return null;
  const comoUtc = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4] ?? '00'}Z`) + Math.floor(Number('0.' + (m[5] ?? '0')) * 1000);
  if (Number.isNaN(comoUtc)) return null;
  // A diferença de Lisboa à volta desse instante; repetida com o resultado, acerta nas horas da mudança.
  let t = comoUtc;
  for (let i = 0; i < 2; i++) t = comoUtc - diferencaMs(new Date(t));
  return new Date(t);
}

function diferencaMs(d: Date): number {
  const local = horaLisboa(d);
  return Date.parse(local.replace(' ', 'T') + 'Z') - Math.floor(d.getTime() / 1000) * 1000;
}

/** Há quanto tempo, em texto curto: "há 5 min", "há 3 h", "há 2 dias". */
export function haQuanto(d: Date | null | undefined, agora = new Date()): string {
  if (!d) return 'nunca';
  const min = Math.round((agora.getTime() - d.getTime()) / 60_000);
  if (min < 1) return 'agora mesmo';
  if (min < 60) return 'há ' + min + ' min';
  const h = Math.round(min / 60);
  if (h < 48) return 'há ' + h + ' h';
  return 'há ' + Math.round(h / 24) + ' dias';
}

/** Data e hora curta em Lisboa para o ecrã: `24/12 14:05`. */
export function quando(d: Date | null | undefined): string {
  if (!d) return '—';
  const h = horaLisboa(d);
  return diaCurto(h.slice(0, 10)) + ' ' + h.slice(11, 16);
}
