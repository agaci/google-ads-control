// A regra do retorno (fase 3): de cada lead, o cliente que ela trouxe e o que ele fez depois. Pura, sem BD: os testes
// correm com datas fixas. Quem lê a BD é negocio.ts.
//
// Como se liga:
//  1. A lead traz um contacto (telefone e/ou email; lido na weby, nunca guardado cá).
//  2. O cliente é o utilizador da Yourbox com esse telefone (os últimos 9 algarismos) ou, se não, esse email.
//  3. Contam os serviços desse cliente feitos depois da lead, até HORIZONTE_DIAS, executados ou cancelados com preço (os
//     que a Yourbox fatura, como no histórico do cliente).
//  4. Se o mesmo cliente deixou várias leads, cada serviço vai para a última lead antes dele (último toque). Um serviço
//     nunca conta duas vezes.
//  5. "Já era cliente": a conta dele existia mais de um dia antes da lead. Os serviços contam na mesma, mas à parte: um
//     cliente antigo que volta pelo anúncio não é o mesmo que um cliente novo.
//
// A margem é price - driverPrice, só nos serviços com driverPrice (sem ele não se sabe o custo).

export const HORIZONTE_DIAS = 365;
const DIA_MS = 86_400_000;

export const normalizar = {
  /** Os últimos 9 algarismos (o número português sem o indicativo), ou null. */
  telefone(v: unknown): string | null {
    const m = String(v ?? '').replace(/\D/g, '').match(/(\d{9})$/);
    return m ? m[1] : null;
  },
  email(v: unknown): string | null {
    const s = String(v ?? '').trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
  },
};

export type LeadParaAtribuir = { chave: string; em: Date; telefone: string | null; email: string | null };
export type Utilizador = { id: string; telefone: string | null; email: string | null; criadoEm: Date | null };
export type Servico = { id: string; cliente: string; em: Date; preco: number; custo: number | null };

export type Resultado = {
  cliente: string | null;
  jaCliente: boolean;
  servicos: number;
  receita: number;
  /** Só dos serviços com custo conhecido. */
  margem: number;
  servicosSemCusto: number;
  primeiroServico: Date | null;
};

const vazio = (): Resultado => ({ cliente: null, jaCliente: false, servicos: 0, receita: 0, margem: 0, servicosSemCusto: 0, primeiroServico: null });
const centimos = (x: number) => Math.round(x * 100) / 100;

/** Um número que pode vir em texto (o price e o driverPrice do Meteor), ou null. */
export function numero(v: unknown): number | null {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) ? x : null;
}

export function atribuir(leads: LeadParaAtribuir[], utilizadores: Utilizador[], servicos: Servico[]): Map<string, Resultado> {
  const porTelefone = new Map<string, Utilizador>();
  const porEmail = new Map<string, Utilizador>();
  // Com dois utilizadores com o mesmo contacto, fica o mais antigo (o cliente "a sério"; o outro é quase sempre uma
  // conta repetida).
  const ordenados = [...utilizadores].sort((a, b) => (a.criadoEm?.getTime() ?? 0) - (b.criadoEm?.getTime() ?? 0));
  for (const u of ordenados) {
    if (u.telefone && !porTelefone.has(u.telefone)) porTelefone.set(u.telefone, u);
    if (u.email && !porEmail.has(u.email)) porEmail.set(u.email, u);
  }

  const out = new Map<string, Resultado>();
  const leadsDoCliente = new Map<string, LeadParaAtribuir[]>();
  for (const l of leads) {
    const r = vazio();
    out.set(l.chave, r);
    const u = (l.telefone && porTelefone.get(l.telefone)) || (l.email && porEmail.get(l.email)) || null;
    if (!u) continue;
    r.cliente = u.id;
    r.jaCliente = !!u.criadoEm && u.criadoEm.getTime() < l.em.getTime() - DIA_MS;
    const lista = leadsDoCliente.get(u.id) ?? [];
    lista.push(l);
    leadsDoCliente.set(u.id, lista);
  }
  for (const lista of leadsDoCliente.values()) lista.sort((a, b) => a.em.getTime() - b.em.getTime());

  const vistos = new Set<string>();
  for (const s of [...servicos].sort((a, b) => a.em.getTime() - b.em.getTime())) {
    if (vistos.has(s.id)) continue;
    vistos.add(s.id);
    const lista = leadsDoCliente.get(s.cliente);
    if (!lista || !(s.preco > 0)) continue;
    // A última lead antes do serviço, dentro do horizonte.
    let dona: LeadParaAtribuir | null = null;
    for (const l of lista) {
      if (l.em.getTime() <= s.em.getTime()) dona = l;
      else break;
    }
    if (!dona || s.em.getTime() - dona.em.getTime() > HORIZONTE_DIAS * DIA_MS) continue;
    const r = out.get(dona.chave)!;
    r.servicos++;
    r.receita = centimos(r.receita + s.preco);
    if (s.custo !== null && s.custo > 0) r.margem = centimos(r.margem + s.preco - s.custo);
    else r.servicosSemCusto++;
    if (!r.primeiroServico || s.em < r.primeiroServico) r.primeiroServico = s.em;
  }
  return out;
}
