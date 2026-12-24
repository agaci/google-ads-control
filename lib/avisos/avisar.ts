// O que se manda, e quando, depois de cada volta da vigia (worker/index.ts):
//  - os alertas abertos que ainda não foram avisados (avisadoEm a null): um email com todos, e um push por alerta;
//  - os críticos que continuam abertos, de lembrarHoras em lembrarHoras;
//  - os que se resolveram (se avisarFecho), mas só os que tinham sido avisados.
// Sem destinatários (ninguém escolhido, nenhum browser), não se marca nada: quando alguém se juntar, recebe os que
// estiverem abertos. Com AVISOS_ENVIO=desligado no ambiente, não sai nada.

import type { Document } from 'mongodb';
import { comPrazo, dbGads } from '../db';
import { quando } from '../tempo';
import type { DocAlerta } from '../vigia/vigiar';
import type { Aviso } from './webpush';
import { destinoDe, destinoDoAdmin, enviar, lerConfig, registarEnvio, urlDosAlertas, type ResultadoEnvio } from './servidor';
import type { Admin } from '../auth/utilizadores';

type Alerta = Pick<DocAlerta, 'chave' | 'nivel' | 'titulo' | 'texto' | 'abertoEm' | 'fechadoEm'>;

const NIVEL = { critico: 'Crítico', aviso: 'Aviso' } as const;

/** O email de uma volta (puro; testes em tests/unit/avisos.test.ts). Sem emojis. */
export function mensagem(novos: Alerta[], lembrar: Alerta[], resolvidos: Alerta[], url: string, agora: Date): { assunto: string; texto: string } | null {
  const total = novos.length + lembrar.length + resolvidos.length;
  if (!total) return null;
  let assunto: string;
  if (total === 1) {
    const [a] = [...novos, ...lembrar, ...resolvidos];
    assunto = (resolvidos.length ? 'Resolvido: ' : lembrar.length ? 'Continua: ' : '') + a.titulo;
  } else {
    const partes = [
      novos.length && (novos.length === 1 ? '1 alerta novo' : novos.length + ' alertas novos'),
      lembrar.length && lembrar.length + ' por resolver',
      resolvidos.length && (resolvidos.length === 1 ? '1 resolvido' : resolvidos.length + ' resolvidos'),
    ].filter(Boolean);
    assunto = partes.join(', ');
  }
  const bloco = (titulo: string, xs: Alerta[], comTexto: boolean) =>
    xs.length
      ? titulo + '\n\n' + xs.map((a) => NIVEL[a.nivel] + ': ' + a.titulo + (comTexto ? '\n' + a.texto : '') + '\n(aberto em ' + quando(a.abertoEm) + ')').join('\n\n') + '\n\n'
      : '';
  const texto =
    bloco('ALERTAS NOVOS', novos, true) +
    bloco('CONTINUAM POR RESOLVER', lembrar, true) +
    bloco('RESOLVIDOS', resolvidos.map((a) => ({ ...a, titulo: a.titulo + ' (fechou em ' + quando(a.fechadoEm) + ')' })), false) +
    'Ver: ' + url + '\n' +
    'Quando: ' + agora.toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' }) + '\n\n' +
    'Enviado pela app Google Ads da Yourbox. Quem recebe escolhe-se em Definições.\n';
  return { assunto: '[YOURBOX-ADS] ' + assunto, texto };
}

/** Um push por alerta; a tag é a chave, para o "resolvido" substituir o aviso do mesmo alerta. */
export function pushesDe(novos: Alerta[], lembrar: Alerta[], resolvidos: Alerta[]): Aviso[] {
  return [
    ...novos.map((a) => ({ titulo: a.titulo, corpo: a.texto, url: '/conversoes', tag: a.chave })),
    ...lembrar.map((a) => ({ titulo: 'Continua: ' + a.titulo, corpo: a.texto, url: '/conversoes', tag: a.chave })),
    ...resolvidos.map((a) => ({ titulo: 'Resolvido: ' + a.titulo, corpo: 'O alerta fechou-se em ' + quando(a.fechadoEm) + '.', url: '/conversoes', tag: a.chave })),
  ];
}

export type ResultadoAvisar = { estado: 'desligado' | 'nada' | 'sem destinatários' | 'enviado'; alertas: number; resultado?: ResultadoEnvio };

export async function avisarAlertas(agora = new Date()): Promise<ResultadoAvisar> {
  const c = await lerConfig();
  if (!c.ligado || process.env.AVISOS_ENVIO === 'desligado') return { estado: 'desligado', alertas: 0 };
  const col = (await dbGads()).collection<DocAlerta & { fimAvisadoEm?: Date; envios?: number }>('alertas');
  const [novos, lembrar, resolvidos] = await Promise.all([
    col.find({ aberto: true, avisadoEm: null }, comPrazo({ sort: { nivel: -1, abertoEm: 1 } })).toArray(),
    c.lembrarHoras > 0
      ? col.find({ aberto: true, nivel: 'critico', avisadoEm: { $lt: new Date(agora.getTime() - c.lembrarHoras * 3600_000) } }, comPrazo()).toArray()
      : Promise.resolve([]),
    c.avisarFecho
      ? col
          .find({ aberto: false, avisadoEm: { $ne: null }, fimAvisadoEm: { $exists: false }, fechadoEm: { $gte: new Date(agora.getTime() - 24 * 3600_000) } } as Document, comPrazo())
          .toArray()
      : Promise.resolve([]),
  ]);
  const total = novos.length + lembrar.length + resolvidos.length;
  if (!total) return { estado: 'nada', alertas: 0 };

  const destino = await destinoDe(c);
  if (!destino.emails.length && !destino.subs.length) return { estado: 'sem destinatários', alertas: total };

  const email = mensagem(novos, lembrar, resolvidos, urlDosAlertas(), agora);
  const resultado = await enviar(email, pushesDe(novos, lembrar, resolvidos), destino);

  // Marca-se depois de tentar: um email que falha não volta a sair de 15 em 15 min (fica no registo dos envios).
  const avisados = [...novos, ...lembrar].map((a) => a._id!);
  if (avisados.length) await col.updateMany({ _id: { $in: avisados } }, { $set: { avisadoEm: agora }, $inc: { envios: 1 } });
  if (resolvidos.length) await col.updateMany({ _id: { $in: resolvidos.map((a) => a._id!) } }, { $set: { fimAvisadoEm: agora } });
  await registarEnvio({
    em: agora,
    tipo: 'alertas',
    assunto: email?.assunto ?? '',
    chaves: [...novos, ...lembrar, ...resolvidos].map((a) => a.chave),
    emails: destino.emails.length,
    browsers: destino.subs.length,
    ...resultado,
  });
  return { estado: 'enviado', alertas: total, resultado };
}

/** O aviso de teste da página Definições: só para quem carregou no botão, com as Definições que estiverem. */
export async function enviarTeste(a: Admin, agora = new Date()): Promise<ResultadoEnvio & { emails: number; browsers: number }> {
  const destino = await destinoDoAdmin(a);
  const assunto = '[YOURBOX-ADS] Aviso de teste';
  const resultado = await enviar(
    {
      assunto,
      texto:
        'Este é um aviso de teste da app Google Ads da Yourbox, pedido por ' + (a.nome || a.email) + '.\n\n' +
        'Se o recebeu, os alertas da vigia das conversões chegam por aqui.\n\n' +
        'Ver: ' + urlDosAlertas() + '\nQuando: ' + agora.toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' }) + '\n',
    },
    [{ titulo: 'Aviso de teste', corpo: 'Os alertas da app Google Ads chegam a este browser.', url: '/definicoes', tag: 'teste' }],
    destino,
  );
  await registarEnvio({ em: agora, tipo: 'teste', assunto, chaves: [], emails: destino.emails.length, browsers: destino.subs.length, ...resultado });
  return { ...resultado, emails: destino.emails.length, browsers: destino.subs.length };
}
