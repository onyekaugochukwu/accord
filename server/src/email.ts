import nodemailer from 'nodemailer';
import { db } from './db.js';
import { decryptSecret, encryptSecret } from './crypto.js';
import { escapeHtml, now } from './util.js';

export interface SmtpRow {
  workspace_id: string;
  host: string;
  port: number;
  secure: number;
  username: string;
  password_enc: string | null;
  from_name: string;
  from_email: string;
  enabled: number;
  updated_at: number;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
  enabled: boolean;
}

export interface SmtpInput {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password?: string;
  fromName: string;
  fromEmail: string;
  enabled: boolean;
}

function rowFor(workspaceId: string): SmtpRow | undefined {
  return db.prepare('SELECT * FROM smtp_configs WHERE workspace_id=?').get(workspaceId) as
    | SmtpRow
    | undefined;
}

export function getSmtpConfig(workspaceId: string): SmtpConfig | null {
  const row = rowFor(workspaceId);
  if (!row) return null;
  return {
    host: row.host,
    port: Number(row.port),
    secure: Boolean(row.secure),
    username: row.username,
    password: decryptSecret(row.password_enc),
    fromName: row.from_name,
    fromEmail: row.from_email,
    enabled: Boolean(row.enabled),
  };
}

export function isPasswordResetConfigured(workspaceId: string): boolean {
  const config = getSmtpConfig(workspaceId);
  return Boolean(config?.enabled && config.host && config.fromEmail);
}

export function smtpSummary(workspaceId: string) {
  const row = rowFor(workspaceId);
  if (!row) {
    return {
      configured: false,
      enabled: false,
      host: '',
      port: 587,
      secure: false,
      username: '',
      fromName: '',
      fromEmail: '',
      hasPassword: false,
      updatedAt: null,
    };
  }
  return {
    configured: Boolean(row.host && row.from_email),
    enabled: Boolean(row.enabled),
    host: row.host,
    port: Number(row.port),
    secure: Boolean(row.secure),
    username: row.username,
    fromName: row.from_name,
    fromEmail: row.from_email,
    hasPassword: Boolean(row.password_enc),
    updatedAt: row.updated_at,
  };
}

export function saveSmtpConfig(workspaceId: string, input: SmtpInput) {
  const existing = rowFor(workspaceId);
  let passwordEnc = existing?.password_enc ?? null;
  if (input.password !== undefined) {
    passwordEnc = input.password.trim() ? encryptSecret(input.password.trim()) : null;
  }

  db.prepare(
    `INSERT INTO smtp_configs
      (workspace_id,host,port,secure,username,password_enc,from_name,from_email,enabled,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(workspace_id) DO UPDATE SET
       host=excluded.host, port=excluded.port, secure=excluded.secure, username=excluded.username,
       password_enc=excluded.password_enc, from_name=excluded.from_name,
       from_email=excluded.from_email, enabled=excluded.enabled, updated_at=excluded.updated_at`,
  ).run(
    workspaceId,
    input.host.trim(),
    input.port,
    input.secure ? 1 : 0,
    input.username.trim(),
    passwordEnc,
    input.fromName.trim(),
    input.fromEmail.trim(),
    input.enabled ? 1 : 0,
    now(),
  );

  return smtpSummary(workspaceId);
}

function transportFor(config: SmtpConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.username ? { user: config.username, pass: config.password } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 25_000,
  });
}

export async function sendSmtpMail(
  config: SmtpConfig,
  mail: { to: string; subject: string; text: string; html?: string },
): Promise<void> {
  if (!config.enabled) throw new Error('Email delivery is disabled');
  if (!config.host || !config.fromEmail) throw new Error('SMTP is not configured');

  await transportFor(config).sendMail({
    from: { name: config.fromName || 'Accord', address: config.fromEmail },
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
  });
}

export async function sendTestEmail(config: SmtpConfig, to: string): Promise<void> {
  const transport = transportFor(config);
  await transport.verify();
  await transport.sendMail({
    from: { name: config.fromName || 'Accord', address: config.fromEmail },
    to,
    subject: 'Accord email test',
    text: 'This is a test message from your Accord workspace. If you can read this, password-reset emails can be delivered.',
    html: '<p>This is a test message from your Accord workspace.</p><p>If you can read this, password-reset emails can be delivered.</p>',
  });
}

export async function sendPasswordResetEmail(options: {
  config: SmtpConfig;
  to: string;
  name: string;
  workspaceName: string;
  resetUrl: string;
  expiresMinutes: number;
}): Promise<void> {
  const { config, to, name, workspaceName, resetUrl, expiresMinutes } = options;
  const safeName = escapeHtml(name);
  const safeWorkspace = escapeHtml(workspaceName);
  const safeUrl = escapeHtml(resetUrl);
  const subject = `Reset your ${workspaceName} password`;
  const text = [
    `Hi ${name},`,
    '',
    `Someone requested a password reset for your ${workspaceName} Accord account.`,
    `Open this link within ${expiresMinutes} minutes to choose a new password:`,
    resetUrl,
    '',
    'If you did not request this, you can ignore this email; your password has not changed.',
  ].join('\n');

  const html = `
    <div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;color:#1d1c1d">
      <h2 style="font-size:20px;margin:0 0 12px">Reset your password</h2>
      <p>Hi ${safeName},</p>
      <p>Someone requested a password reset for your <strong>${safeWorkspace}</strong> Accord account.</p>
      <p><a href="${safeUrl}" style="display:inline-block;background:#007a5a;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:700">Choose a new password</a></p>
      <p style="color:#616061;font-size:13px">This link expires in ${expiresMinutes} minutes. If you did not request it, you can ignore this email; your password has not changed.</p>
      <p style="color:#868686;font-size:12px;word-break:break-all">${safeUrl}</p>
    </div>
  `;

  await sendSmtpMail(config, { to, subject, text, html });
}

export async function sendWelcomeEmail(options: {
  config: SmtpConfig;
  to: string;
  name: string;
  workspaceName: string;
  url: string;
  days: number;
}): Promise<void> {
  const { config, to, name, workspaceName, url, days } = options;
  const body = `An account has been created for you. Your sign-in email is ${to}. Choose a password within ${days} days to get started. If the link has expired, ask your admin for a new one.`;
  const safeUrl = escapeHtml(url);
  await sendSmtpMail(config, {
    to,
    subject: `Welcome to ${workspaceName}`,
    text: `Hi ${name},\n\n${body}\n\n${url}`,
    html: `
      <div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;color:#1d1c1d">
        <h2 style="font-size:20px;margin:0 0 12px">Welcome to ${escapeHtml(workspaceName)}</h2>
        <p>Hi ${escapeHtml(name)},</p>
        <p style="line-height:1.5">${escapeHtml(body)}</p>
        <p><a href="${safeUrl}" style="display:inline-block;background:#007a5a;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:700">Choose a password</a></p>
        <p style="color:#868686;font-size:12px;word-break:break-all">${safeUrl}</p>
      </div>
    `,
  });
}

export async function sendNotificationEmail(
  config: SmtpConfig,
  to: string,
  options: { title: string; body: string; url: string },
): Promise<void> {
  const safeTitle = escapeHtml(options.title);
  const safeBody = escapeHtml(options.body);
  const safeUrl = escapeHtml(options.url);
  await sendSmtpMail(config, {
    to,
    subject: options.title,
    text: `${options.title}\n\n${options.body}\n\n${options.url}`,
    html: `
      <div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;color:#1d1c1d">
        <h2 style="font-size:18px;margin:0 0 10px">${safeTitle}</h2>
        <p style="line-height:1.5">${safeBody}</p>
        <p><a href="${safeUrl}" style="display:inline-block;background:#007a5a;color:#fff;text-decoration:none;padding:9px 14px;border-radius:6px;font-weight:700">Open Accord</a></p>
        <p style="color:#868686;font-size:11px;word-break:break-all">${safeUrl}</p>
      </div>
    `,
  });
}
