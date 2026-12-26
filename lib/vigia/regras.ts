// As regras da vigia das conversões. Puro: sem BD nem rede, para se testar com datas fixas
// (tests/unit/vigia.test.ts).
//
// Porquê: de 3 a 14/12/2026 a Google não conseguiu ir buscar o CSV das conversões ao dashboard de leads. O Google Ads
// só dizia "Ficheiro não encontrado", as conversões foram a zero e a licitação (que vive delas) deitou as impressões
// abaixo. Ninguém deu por isso durante 11 dias. Estas regras olham para o mesmo problema por três lados:
//  1. do lado da Google: o diagnóstico dos carregamentos da acção que conta (estado, erros, último carregamento);
//  2. dos números: dias úteis com cliques e sem conversões, ou com bem menos do que o habitual;
//  3. do lado do dashboard de leads: se a Google foi de facto buscar o ficheiro (conversionExportLog).
// Junta dois avisos do resto da conta: anúncios activos reprovados e campanhas limitadas pelo orçamento.
//
// Como corre a importação hoje: os cliques e as leads são do dia D; a Google vai buscar o CSV às 03:27 de D+1 e
// carrega-o às 03:30; as conversões contam no dia do CLIQUE. Por isso um dia só se julga a partir do meio-dia do dia
// seguinte. O resumo dos carregamentos da Google chega com quase um dia de atraso: não serve para o "hoje".

import type { DocAccao } from '../sync/consultas';
import { diaCurto, diaDaSemana, horaLisboa, nomeDoDia, quando, somarDias } from '../tempo';

export type Nivel = 'critico' | 'aviso';
export type Condicao = { chave: string; nivel: Nivel; titulo: string; texto: string };

export type DiaConta = { data: string; cliques: number; conversoes: number };
export type PedidoCsv = { at: Date; status: number; rows: number | null };

export type ConfigVigia = {
  /** Um dia só conta para as regras das conversões com pelo menos estes cliques (os fins-de-semana ficam de fora). */
  minCliques: number;
  /** Sem carregamento novo há mais do que isto: alarme. 80 h cobre o fim-de-semana e o atraso do resumo. */
  horasSemCarregamento: number;
  /** A Google não vai buscar o ficheiro há mais do que isto: alarme (a Programação é diária, às 03:27). */
  horasSemPedidoCsv: number;
  /** Aviso quando a taxa de conversão dos últimos dias úteis cai abaixo desta fracção da habitual. */
  quedaTaxa: number;
  /** A sincronização sem correr bem há mais do que isto: aviso (os números do ecrã estão velhos). */
  horasSemSync: number;
};

export const CONFIG_VIGIA: ConfigVigia = { minCliques: 20, horasSemCarregamento: 80, horasSemPedidoCsv: 30, quedaTaxa: 0.4, horasSemSync: 3 };

export type EntradaVigia = {
  agora: Date;
  /** Os totais da conta por dia (de todas as campanhas), dos últimos 35 dias ou mais. */
  dias: DiaConta[];
  accoes: DocAccao[];
  /** Os pedidos da Programação da Google ao CSV (só os dela); null quando não há registos para ler. */
  pedidosCsv: PedidoCsv[] | null;
  ultimaSyncOk: Date | null;
  /** As campanhas activas limitadas pelo orçamento (o estado principal da Google), e os anúncios activos reprovados. */
  limitadas?: { id: string; nome: string }[];
  reprovados?: { id: string; campanha: string; grupo: string; titulo: string; politicas: string[] }[];
  /** Fase 5: o envio dos clientes à Google (lib/conversoes). O erro da última volta e as recusas dos últimos 3 dias. */
  envioClientes?: { erro: string | null; recusas: { motivo: string; n: number }[] } | null;
  config?: ConfigVigia;
};

const horas = (ms: number) => ms / 3600_000;

/**
 * Um ficheiro vazio só é estranho depois de um dia útil com cliques: depois de um fim-de-semana, de um feriado ou de um
 * dia com as campanhas em pausa (ex.: o Natal de 2026, com a URGENTE pausada), é normal não haver conversões.
 */
function vazioConta(e: EntradaVigia, pedido: Date, minCliques: number): boolean {
  const ontem = somarDias(horaLisboa(pedido).slice(0, 10), -1);
  return diaDaSemana(ontem) % 6 !== 0 && (e.dias.find((d) => d.data === ontem)?.cliques ?? 0) >= minCliques;
}
const fmt1 = (n: number) => n.toLocaleString('pt-PT', { maximumFractionDigits: 1 });
const dia = (d: string) => nomeDoDia(d) + ' ' + diaCurto(d);

/** O dia já se pode julgar: passou o meio-dia (Lisboa) do dia seguinte, quando o carregamento já devia ter entrado. */
export function diaFechado(data: string, agora: Date): boolean {
  return horaLisboa(agora) >= somarDias(data, 1) + ' 12:00:00';
}

/** As acções que contam para a coluna "Conversões" (as que a licitação usa). */
export const accoesQueContam = (accoes: DocAccao[]) => accoes.filter((a) => a.estado === 'ENABLED' && a.incluida);

export function avaliar(e: EntradaVigia): Condicao[] {
  const c = e.config ?? CONFIG_VIGIA;
  const agora = e.agora.getTime();
  const out: Condicao[] = [];

  // 0. A própria sincronização: sem ela, tudo o resto olha para números velhos.
  if (!e.ultimaSyncOk || horas(agora - e.ultimaSyncOk.getTime()) > c.horasSemSync) {
    out.push({
      chave: 'sync-parada',
      nivel: 'aviso',
      titulo: 'A sincronização com a Google está parada',
      texto:
        'A última leitura completa da Google foi ' + (e.ultimaSyncOk ? 'em ' + quando(e.ultimaSyncOk) : 'nunca') +
        '. Os números e os outros alertas podem estar desactualizados. Veja o registo em Ligação à Google.',
    });
  }

  // 1. Do lado da Google: as acções que contam e o diagnóstico dos carregamentos.
  const contam = accoesQueContam(e.accoes);
  if (e.accoes.length && !contam.length) {
    out.push({
      chave: 'sem-accao-principal',
      nivel: 'critico',
      titulo: 'Nenhuma acção de conversão conta para as Conversões',
      texto:
        'Não há nenhuma acção activa incluída na coluna "Conversões". A licitação deixa de ter com que trabalhar. ' +
        'No Google Ads: Objetivos > Conversões > Resumo.',
    });
  }
  for (const a of contam.filter((x) => x.tipo.startsWith('UPLOAD'))) {
    const nome = '"' + a.nome + '"';
    const ultimo = a.carregamentos.map((r) => r.ultimoEm).filter((d): d is Date => !!d).sort((x, y) => y.getTime() - x.getTime())[0];
    if (!ultimo || horas(agora - ultimo.getTime()) > c.horasSemCarregamento) {
      out.push({
        chave: 'carregamento-parado:' + a._id,
        nivel: 'critico',
        titulo: 'A Google não carrega conversões de ' + nome,
        texto:
          (ultimo ? 'O último carregamento foi em ' + quando(ultimo) + '.' : 'A Google não tem nenhum carregamento registado.') +
          ' Veja no Google Ads em Objetivos > Carregamentos se a Programação deu erro (ex.: "Ficheiro não encontrado"), ' +
          'e no dashboard de leads se o ficheiro foi pedido.',
      });
    }
    for (const r of a.carregamentos) {
      if (r.estado === 'NEEDS_ATTENTION' || r.estado === 'NO_RECENT_UPLOAD') {
        out.push({
          chave: 'carregamento-estado:' + a._id + ':' + r.cliente,
          nivel: 'aviso',
          titulo: 'O diagnóstico da Google pede atenção para ' + nome,
          texto:
            'Estado dos carregamentos: ' + (r.estado === 'NEEDS_ATTENTION' ? 'precisa de atenção' : 'sem carregamentos recentes') +
            '. Detalhe em Objetivos > Carregamentos > Diagnóstico.',
        });
      }
      if (r.alertas.length) {
        out.push({
          chave: 'carregamento-erros:' + a._id + ':' + r.cliente,
          nivel: 'aviso',
          titulo: 'A Google rejeitou parte das conversões de ' + nome,
          texto: 'Erros: ' + r.alertas.map((x) => x.erro + ' (' + fmt1(x.pct * 100) + ' %)').join('; ') + '.',
        });
      }
      const ultimoDia = r.dias[r.dias.length - 1];
      if (ultimoDia && ultimoDia.falhados > 0 && ultimoDia.sucesso === 0) {
        out.push({
          chave: 'carregamento-falhou:' + a._id + ':' + r.cliente,
          nivel: 'critico',
          titulo: 'O último carregamento de ' + nome + ' falhou todo',
          texto: 'Em ' + diaCurto(ultimoDia.dia) + ' a Google rejeitou ' + ultimoDia.falhados + ' conversões e não aceitou nenhuma.',
        });
      }
    }
  }

  // 2. Dos números: os dias úteis já fechados (com cliques suficientes).
  const uteis = e.dias
    .filter((d) => d.cliques >= c.minCliques && diaFechado(d.data, e.agora))
    .sort((x, y) => y.data.localeCompare(x.data));
  const recente = uteis[0];
  const taxa = (ds: DiaConta[]) => {
    const cl = ds.reduce((s, d) => s + d.cliques, 0);
    return cl ? ds.reduce((s, d) => s + d.conversoes, 0) / cl : 0;
  };
  if (recente && horas(agora - Date.parse(recente.data + 'T12:00:00Z')) < 8 * 24) {
    const habituais = uteis.filter((d) => d.data < somarDias(recente.data, -3) && d.data >= somarDias(recente.data, -31));
    const habitual = habituais.length >= 5 ? taxa(habituais) : 0;
    const textoHabitual = habitual ? ' Num dia útil normal há ' + fmt1(habitual * 100) + ' conversões por 100 cliques.' : '';
    let seguidos = 0;
    while (seguidos < uteis.length && uteis[seguidos].conversoes === 0) seguidos++;
    if (seguidos > 0) {
      out.push({
        chave: 'conversoes-a-zero',
        nivel: 'critico',
        titulo: 'Cliques sem conversões ' + (seguidos > 1 ? 'há ' + seguidos + ' dias úteis' : 'em ' + dia(recente.data)),
        texto:
          'Os ' + recente.cliques + ' cliques de ' + dia(recente.data) + ' não têm nenhuma conversão' +
          (seguidos > 1 ? ', e os ' + (seguidos - 1) + ' dias úteis antes também não' : '') + '.' + textoHabitual +
          ' Quase sempre é a importação: veja se a Google foi buscar o ficheiro. Não mexa na licitação até as conversões voltarem.',
      });
    } else if (habitual) {
      const ultimos = uteis.slice(0, 3);
      const agoraTaxa = taxa(ultimos);
      if (agoraTaxa < habitual * c.quedaTaxa) {
        out.push({
          chave: 'conversoes-abaixo',
          nivel: 'aviso',
          titulo: 'Conversões bem abaixo do habitual',
          texto:
            'Nos últimos ' + ultimos.length + ' dias úteis (' + ultimos.map((d) => diaCurto(d.data)).reverse().join(', ') + ') houve ' +
            fmt1(agoraTaxa * 100) + ' conversões por 100 cliques.' + textoHabitual +
            ' Pode ser a importação a falhar em parte, ou leads que deixaram de chegar.',
        });
      }
    }
  }

  // 3. O resto da conta: anúncios reprovados (deixam de aparecer) e campanhas presas no orçamento.
  if (e.reprovados?.length) {
    const r = e.reprovados;
    out.push({
      chave: 'anuncios-reprovados',
      nivel: 'aviso',
      titulo: r.length === 1 ? 'Um anúncio activo foi reprovado' : r.length + ' anúncios activos foram reprovados',
      texto:
        r
          .slice(0, 5)
          .map((a) => '"' + a.titulo + '" (' + a.campanha + ' · ' + a.grupo + (a.politicas.length ? '; ' + a.politicas.join(', ') : '') + ')')
          .join('; ') +
        (r.length > 5 ? ' e mais ' + (r.length - 5) : '') +
        '. Um anúncio reprovado não aparece. Veja o motivo no Google Ads e corrija, ou recorra.',
    });
  }
  for (const c of e.limitadas ?? []) {
    out.push({
      chave: 'campanha-limitada:' + c.id,
      nivel: 'aviso',
      titulo: 'A campanha "' + c.nome + '" está limitada pelo orçamento',
      texto: 'A Google diz que a campanha podia ter mais impressões com mais orçamento por dia. Veja se compensa, pelo custo por conversão.',
    });
  }

  // 4. Do lado do dashboard de leads: se a Google foi buscar o ficheiro.
  if (e.pedidosCsv) {
    const ultimo = [...e.pedidosCsv].sort((x, y) => y.at.getTime() - x.at.getTime())[0];
    if (!ultimo || horas(agora - ultimo.at.getTime()) > c.horasSemPedidoCsv) {
      out.push({
        chave: 'csv-sem-pedido',
        nivel: 'critico',
        titulo: 'A Google não foi buscar o ficheiro das conversões',
        texto:
          (ultimo ? 'O último pedido da Programação ao dashboard de leads foi em ' + quando(ultimo.at) + '.' : 'Não há pedidos da Programação registados.') +
          ' Foi o que aconteceu de 3 a 14/12: um bloqueio (a regra da Cloudflare) antes de o pedido chegar.',
      });
    } else if (ultimo.status !== 200) {
      out.push({
        chave: 'csv-erro',
        nivel: 'critico',
        titulo: 'O ficheiro das conversões deu erro à Google',
        texto: 'O pedido de ' + quando(ultimo.at) + ' recebeu HTTP ' + ultimo.status + ' do dashboard de leads.',
      });
    } else if (ultimo.rows === 0 && vazioConta(e, ultimo.at, c.minCliques)) {
      out.push({
        chave: 'csv-vazio',
        nivel: 'aviso',
        titulo: 'O ficheiro das conversões saiu vazio',
        texto: 'O pedido de ' + quando(ultimo.at) + ' não levou nenhuma conversão, depois de um dia útil.',
      });
    }
  }

  // 5. O envio dos clientes à Google (fase 5).
  if (e.envioClientes?.erro) {
    out.push({
      chave: 'clientes-envio',
      nivel: 'aviso',
      titulo: 'O envio dos clientes à Google falhou',
      texto: 'A última volta do envio das conversões "Cliente Yourbox" falhou: ' + e.envioClientes.erro.slice(0, 300),
    });
  }
  const recusas = (e.envioClientes?.recusas ?? []).filter((x) => x.n > 0);
  if (recusas.length) {
    out.push({
      chave: 'clientes-recusas',
      nivel: 'aviso',
      titulo: 'A Google recusou conversões de clientes',
      texto: 'Nos últimos 3 dias: ' + recusas.map((x) => x.n + ' por ' + x.motivo).join(', ') + '. As recusadas não se voltam a mandar.',
    });
  }

  return out;
}
