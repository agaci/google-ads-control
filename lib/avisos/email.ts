// Os emails dos alertas, por SMTP pelo MAIL_URL, como a yourbox-next (lib/email/enviar.ts): o mesmo valor que lá
// está (o Mailjet). Sem MAIL_URL, o email não sai: fica só no registo (em desenvolvimento é o normal).
//
// Prazos: 20 s para ligar, cumprimentar e cada resposta do SMTP; 45 s para o envio todo.

import nodemailer, { type Transporter } from 'nodemailer';

const PRAZO_MS = 20_000;
let transporte: Transporter | null = null;

export const remetente = () => process.env.EMAIL_DE || 'info@weby.com.pt';
export const emailConfigurado = () => !!process.env.MAIL_URL;

export type Email = { to: string[]; subject: string; text: string };

export async function enviarEmail(e: Email): Promise<'enviado' | 'registado'> {
  if (!e.to.length) return 'registado';
  if (!process.env.MAIL_URL) {
    console.log(new Date().toISOString(), '[email] não enviado (sem MAIL_URL): para', e.to.join(', '), '|', e.subject);
    return 'registado';
  }
  transporte ??= nodemailer.createTransport({
    url: process.env.MAIL_URL,
    connectionTimeout: PRAZO_MS,
    greetingTimeout: PRAZO_MS,
    socketTimeout: PRAZO_MS,
  });
  await transporte.sendMail({ from: remetente(), to: e.to, subject: e.subject, text: e.text, signal: AbortSignal.timeout(45_000) });
  console.log(new Date().toISOString(), '[email] enviado: para', e.to.join(', '), '|', e.subject);
  return 'enviado';
}
