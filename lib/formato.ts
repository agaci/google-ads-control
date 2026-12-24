// Números no formato de Portugal.

const EUR = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });
const INT = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 });
const DEC1 = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const euros = (v: number) => EUR.format(v);
export const inteiro = (v: number) => INT.format(v);
export const umaCasa = (v: number) => DEC1.format(v);

/** Percentagem de uma razão (0,034 → "3,4 %"); traço se não houver base. */
export function pct(parte: number, total: number): string {
  return total > 0 ? DEC1.format((parte / total) * 100) + ' %' : '—';
}

/** Divisão para mostrar (custo por conversão, CPC); traço se não houver base. */
export function porCada(valor: number, n: number): string {
  return n > 0 ? EUR.format(valor / n) : '—';
}

/** Uma palavra-chave como o Google Ads a mostra: [exacta], "frase", ampla. */
export function comCorrespondencia(texto: string, tipo: string): string {
  return tipo === 'EXACT' ? '[' + texto + ']' : tipo === 'PHRASE' ? '"' + texto + '"' : texto;
}
