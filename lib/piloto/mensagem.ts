// O email do relatório do piloto: o que fez, o que espera aprovação, o que os travões recusaram, e porquê. Puro (testes
// em tests/unit/piloto.test.ts). Sem emojis (CLAUDE.md).

import { NOME_MODO } from './config';
import type { DocRelatorio, PropostaRelatorio } from './relatorios';

const eur = (v: number) => v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

function bloco(titulo: string, ps: PropostaRelatorio[], comMotivo: boolean): string {
  if (!ps.length) return '';
  return (
    titulo + '\n' +
    ps
      .map(
        (p, i) =>
          '  ' + (i + 1) + '. ' + p.titulo + '\n' +
          '     Porquê: ' + p.porque + '\n' +
          (p.esperado ? '     Espera-se: ' + p.esperado + '\n' : '') +
          (comMotivo && (p.motivo || p.erro) ? '     ' + (p.erro ? 'Erro: ' + p.erro : 'Nota: ' + p.motivo) + '\n' : ''),
      )
      .join('') +
    '\n'
  );
}

export function emailDoRelatorio(r: DocRelatorio, url: string): { assunto: string; texto: string } {
  const ps = r.propostas;
  const de = (e: PropostaRelatorio['estado']) => ps.filter((p) => p.estado === e);
  const aplicadas = de('aplicada');
  const porAprovar = de('por aprovar');
  const sombra = de('sombra');
  const conta = r.teste ? ' [CONTA DE TESTE]' : '';
  const partes = [
    aplicadas.length ? aplicadas.length + ' aplicadas' : '',
    porAprovar.length ? porAprovar.length + ' por aprovar' : '',
    sombra.length ? sombra.length + ' em sombra' : '',
  ].filter(Boolean);
  const assunto = '[YOURBOX-ADS] Piloto ' + r.dia.split('-').reverse().join('/') + ': ' + (partes.length ? partes.join(', ') : 'sem alterações') + conta;
  const n = r.numeros;
  const texto =
    'Relatório do piloto automático, ' + r.dia.split('-').reverse().join('/') + ' (modo ' + NOME_MODO[r.modo] + ')' + conta + '\n' +
    'Objectivo: ' + r.objectivo + '\n' +
    'Gasto do mês: ' + eur(n.gastoMes) + '; a este ritmo, ' + eur(n.projeccao) + ' (tecto ' + eur(n.tecto) + ').\n' +
    'Leads: ' + n.leads7 + ' nos últimos 7 dias, ' + n.leadsAntes7 + ' nos 7 antes.' + (n.conversoesAEntrar ? '' : ' As conversões NÃO estão a entrar na Google.') + '\n\n' +
    'RESUMO\n' + r.resumo + '\n\n' +
    bloco('O QUE O PILOTO FEZ', aplicadas, false) +
    bloco('À ESPERA DE APROVAÇÃO (aplica-se em ' + url + ')', porAprovar, true) +
    bloco('O QUE TERIA FEITO (modo sombra: nada foi aplicado)', sombra, false) +
    bloco('NÃO APLICADAS (os travões ou a Google recusaram)', [...de('falhou'), ...de('recusada')], true) +
    'A ANÁLISE\n' + r.situacao + '\n\n' +
    (r.vigiar.length ? 'A VIGIAR\n' + r.vigiar.map((v) => '  - ' + v).join('\n') + '\n\n' : '') +
    'Ver: ' + url + '\n' +
    'Análise feita por ' + r.ia.modelo + '. O modo e os limites escolhem-se nas Definições; o botão Parar desliga o piloto.\n';
  return { assunto, texto };
}
