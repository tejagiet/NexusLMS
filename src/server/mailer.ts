import { Injectable } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export interface SmtpConfig {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  replyTo?: string;
}

export interface SmtpStatus {
  configured: boolean;
  enabled: boolean;
  host: string | null;
  port: number | null;
  secure: boolean;
  from: string | null;
  replyTo: string | null;
  user: string | null;
}

export interface CredentialEmailInput {
  to: string;
  name: string;
  roleLabel: string;
  loginIdentifier: string;
  password: string;
  pin?: string | null;
  employeeId?: string | null;
  loginUrl?: string;
  websiteUrl?: string;
  verifyUrl?: string | null;
}

export interface VerificationEmailInput {
  to: string;
  name: string;
  pin?: string | null;
  employeeId?: string | null;
  verifyUrl: string;
  websiteUrl?: string;
}

export interface PasswordResetOtpInput {
  to: string;
  name: string;
  otp: string;
  websiteUrl?: string;
}

export interface NoticeEmailInput {
  to: string;
  name: string;
  noticeType: string;
  title: string;
  body: string;
  linkPath?: string;
  websiteUrl?: string;
}

export interface AccountUpdatedEmailInput {
  to: string;
  name: string;
  heading?: string;
  summary: string;
  changes: Array<{ label: string; value: string }>;
  websiteUrl?: string;
}

export interface MailSendResult {
  sent: boolean;
  messageId?: string;
  error?: string;
}

export interface BulkMailSummary {
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  errors: Array<{ to: string; error: string }>;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function readSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim() || '';
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS?.trim() || '';
  const enabledEnv = process.env.SMTP_ENABLED?.trim().toLowerCase();
  const enabled = enabledEnv !== 'false' && enabledEnv !== '0' && enabledEnv !== 'no';
  if (!enabled || !host || !user || !pass) return null;

  const portRaw = Number(process.env.SMTP_PORT || '587');
  const port = Number.isInteger(portRaw) && portRaw >= 1 && portRaw <= 65535 ? portRaw : 587;
  const secureEnv = process.env.SMTP_SECURE?.trim().toLowerCase();
  const secure = secureEnv === 'true' || secureEnv === '1' || secureEnv === 'yes' ? true : secureEnv === 'false' || secureEnv === '0' || secureEnv === 'no' ? false : port === 465;
  const from = process.env.SMTP_FROM?.trim() || `NEXUS LMS <${user}>`;
  const replyTo = process.env.SMTP_REPLY_TO?.trim() || undefined;

  return { enabled, host, port, secure, user, pass, from, replyTo };
}

export function defaultWebsiteUrl(): string {
  const explicit = (process.env.PUBLIC_WEBSITE_URL?.trim() || process.env.FRONTEND_URL?.trim() || '').replace(/\/+$/, '');
  if (!explicit) return 'https://nexusgpoly.in';
  const lower = explicit.toLowerCase();
  if (
    lower.includes('lms.gietpoly.in') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('.vercel.app')
  ) {
    return 'https://nexusgpoly.in';
  }
  return explicit;
}

export function defaultLoginUrl(): string {
  return `${defaultWebsiteUrl()}/login`;
}

function maskUser(user: string): string {
  const at = user.indexOf('@');
  if (at <= 1) return user.slice(0, 1) + '***';
  const local = user.slice(0, at);
  const domain = user.slice(at);
  return `${local.slice(0, Math.min(2, local.length))}***${domain}`;
}

function renderCredentialEmail(input: CredentialEmailInput) {
  const websiteUrl = (input.websiteUrl || defaultWebsiteUrl()).replace(/\/+$/, '');
  const loginUrl = input.loginUrl || `${websiteUrl}/login`;
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Full Name', value: input.name },
    { label: 'Role', value: input.roleLabel },
    { label: 'Email ID', value: input.to }
  ];
  if (input.pin) rows.push({ label: 'PIN Number', value: input.pin });
  if (input.employeeId) rows.push({ label: 'Employee ID', value: input.employeeId });
  if (input.loginIdentifier && input.loginIdentifier !== input.to && input.loginIdentifier !== input.pin && input.loginIdentifier !== input.employeeId) {
    rows.push({ label: 'Login ID', value: input.loginIdentifier });
  }
  rows.push({ label: 'Password', value: input.password });
  rows.push({ label: 'Website URL', value: websiteUrl });

  const subject = input.verifyUrl
    ? `Welcome to NEXUS LMS — Verify Your Email & Account Credentials`
    : `Your NEXUS LMS Account Credentials (${input.roleLabel})`;

  const textLines = [
    `Hello ${input.name},`,
    '',
    `Welcome to NEXUS LMS (GIET Polytechnic College). Your account has been created.`,
    '',
    '--- Your Login Details ---',
    ...rows.map(r => `${r.label}: ${r.value}`),
    `Login Portal: ${loginUrl}`,
    ''
  ];

  if (input.verifyUrl) {
    textLines.push(
      '--- Action Required: Verify Your Email ---',
      `Please verify your email address by opening this link (valid for 7 days):`,
      input.verifyUrl,
      ''
    );
  }

  textLines.push(
    'For your security, please sign in and change your password after your first login.',
    'If you did not expect this email, contact your department HOD.',
    '',
    `Website: ${websiteUrl}`,
    '— NEXUS LMS Team'
  );

  const htmlRows = rows
    .map(
      r => `
      <tr>
        <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;color:#475569;font-size:13px;font-weight:600;width:38%;background:#f8fafc;">${escapeHtml(r.label)}</td>
        <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;color:#0f172a;font-size:14px;font-family:'Segoe UI',Roboto,monospace;word-break:break-word;">${
          r.label === 'Website URL'
            ? `<a href="${escapeHtml(websiteUrl)}" style="color:#0f5132;text-decoration:none;font-weight:600;">${escapeHtml(websiteUrl)}</a>`
            : escapeHtml(r.value)
        }</td>
      </tr>`
    )
    .join('');

  const verifyBlock = input.verifyUrl
    ? `
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:16px 18px;margin:20px 0;">
          <div style="font-size:14px;font-weight:700;color:#065f46;margin-bottom:6px;">Action Required: Verify Your Email Address</div>
          <p style="margin:0 0 14px;font-size:13px;color:#064e3b;line-height:1.5;">
            Please confirm that <strong>${escapeHtml(input.to)}</strong> belongs to you so you can receive academic notices and password recovery emails. This link expires in 7 days.
          </p>
          <div style="text-align:center;">
            <a href="${escapeHtml(input.verifyUrl)}" style="display:inline-block;background:#0f5132;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;">
              Verify My Email Address
            </a>
          </div>
          <p style="margin:12px 0 0;font-size:11px;color:#475569;word-break:break-all;">
            Or copy this link: <a href="${escapeHtml(input.verifyUrl)}" style="color:#0f5132;">${escapeHtml(input.verifyUrl)}</a>
          </p>
        </div>`
    : '';

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="background:#0f5132;padding:22px 26px;color:#ffffff;">
        <div style="font-size:20px;font-weight:700;letter-spacing:0.3px;">NEXUS LMS</div>
        <div style="font-size:12px;opacity:0.9;margin-top:3px;">GIET Polytechnic College · ${escapeHtml(websiteUrl)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:26px;">
        <p style="margin:0 0 10px;font-size:16px;">Hello <strong>${escapeHtml(input.name)}</strong>,</p>
        <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#334155;">
          Your institutional <strong>${escapeHtml(input.roleLabel)}</strong> account is ready. Keep the credentials below safe and use them to sign in to NEXUS LMS.
        </p>
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;overflow:hidden;margin-bottom:18px;">
          ${htmlRows}
        </table>
        ${verifyBlock}
        <div style="text-align:center;margin:20px 0 18px;">
          <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:${input.verifyUrl ? '#ffffff' : '#0f5132'};color:${input.verifyUrl ? '#0f5132' : '#ffffff'};border:1.5px solid #0f5132;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:8px;">
            Open NEXUS LMS Portal
          </a>
        </div>
        <p style="margin:0 0 8px;font-size:12px;color:#475569;line-height:1.5;">
          <strong>Security reminder:</strong> Please change your password after your first sign-in. Never share your login credentials with others.
        </p>
        <p style="margin:0;font-size:12px;color:#64748b;line-height:1.5;">
          Official Website: <a href="${escapeHtml(websiteUrl)}" style="color:#0f5132;text-decoration:none;font-weight:600;">${escapeHtml(websiteUrl)}</a> · Need help? Contact your department HOD.
        </p>
      </td>
    </tr>
    <tr>
      <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 26px;font-size:11px;color:#64748b;text-align:center;">
        © ${new Date().getFullYear()} NEXUS LMS · GIET Polytechnic College · <a href="${escapeHtml(websiteUrl)}" style="color:#0f5132;text-decoration:none;">${escapeHtml(websiteUrl)}</a>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text: textLines.join('\n'), html };
}

function renderVerificationEmail(input: VerificationEmailInput) {
  const websiteUrl = (input.websiteUrl || defaultWebsiteUrl()).replace(/\/+$/, '');
  const idLine = input.pin ? `PIN Number: ${input.pin}` : input.employeeId ? `Employee ID: ${input.employeeId}` : null;
  const subject = 'Verify your email address — NEXUS LMS';
  const text = [
    `Hello ${input.name},`,
    '',
    'Please verify your email address for your NEXUS LMS account.',
    ...(idLine ? [idLine] : []),
    `Email ID: ${input.to}`,
    '',
    `Verify link (valid for 7 days): ${input.verifyUrl}`,
    `Website: ${websiteUrl}`,
    '',
    '— NEXUS LMS Team'
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="background:#0f5132;padding:20px 24px;color:#ffffff;">
        <div style="font-size:18px;font-weight:700;">NEXUS LMS</div>
        <div style="font-size:12px;opacity:0.9;">GIET Polytechnic College · ${escapeHtml(websiteUrl)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <p style="margin:0 0 12px;font-size:15px;">Hello <strong>${escapeHtml(input.name)}</strong>,</p>
        <p style="margin:0 0 16px;font-size:14px;color:#334155;line-height:1.5;">
          Please verify <strong>${escapeHtml(input.to)}</strong>${input.pin ? ` for student PIN <strong>${escapeHtml(input.pin)}</strong>` : ''} to activate full email notifications and account security.
        </p>
        <div style="text-align:center;margin:20px 0;">
          <a href="${escapeHtml(input.verifyUrl)}" style="display:inline-block;background:#0f5132;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;">
            Verify My Email Address
          </a>
        </div>
        <p style="margin:0 0 10px;font-size:11px;color:#64748b;word-break:break-all;">Link: ${escapeHtml(input.verifyUrl)}</p>
        <p style="margin:0;font-size:12px;color:#64748b;">Website: <a href="${escapeHtml(websiteUrl)}" style="color:#0f5132;font-weight:600;text-decoration:none;">${escapeHtml(websiteUrl)}</a></p>
      </td>
    </tr>
  </table>
</body>
</html>`;
  return { subject, text, html };
}

@Injectable()
export class MailerService {
  private transporter: Transporter | null = null;
  private cachedKey = '';

  getConfig(): SmtpConfig | null {
    return readSmtpConfig();
  }

  isConfigured(): boolean {
    return Boolean(readSmtpConfig());
  }

  getStatus(): SmtpStatus {
    const cfg = readSmtpConfig();
    if (!cfg) {
      const enabledEnv = process.env.SMTP_ENABLED?.trim().toLowerCase();
      return {
        configured: false,
        enabled: enabledEnv !== 'false' && enabledEnv !== '0' && enabledEnv !== 'no',
        host: process.env.SMTP_HOST?.trim() || null,
        port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) || null : null,
        secure: false,
        from: process.env.SMTP_FROM?.trim() || null,
        replyTo: process.env.SMTP_REPLY_TO?.trim() || null,
        user: process.env.SMTP_USER?.trim() ? maskUser(process.env.SMTP_USER.trim()) : null
      };
    }
    return {
      configured: true,
      enabled: cfg.enabled,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      from: cfg.from,
      replyTo: cfg.replyTo || null,
      user: maskUser(cfg.user)
    };
  }

  private getTransporter(): { transporter: Transporter; config: SmtpConfig } {
    const config = readSmtpConfig();
    if (!config) {
      throw new Error('SMTP server is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS.');
    }
    const key = `${config.host}:${config.port}:${config.secure}:${config.user}:${config.pass}`;
    if (!this.transporter || this.cachedKey !== key) {
      this.transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        pool: true,
        maxConnections: 3,
        maxMessages: 100,
        auth: {
          user: config.user,
          pass: config.pass
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
      });
      this.cachedKey = key;
    }
    return { transporter: this.transporter, config };
  }

  async verify(): Promise<{ ok: boolean; error?: string }> {
    try {
      const { transporter } = this.getTransporter();
      await transporter.verify();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'SMTP verification failed' };
    }
  }

  async sendCredentialEmail(input: CredentialEmailInput): Promise<MailSendResult> {
    if (!this.isConfigured()) {
      return { sent: false, error: 'SMTP server is not configured' };
    }
    try {
      const { transporter, config } = this.getTransporter();
      const { subject, text, html } = renderCredentialEmail(input);
      const info = await transporter.sendMail({
        from: config.from,
        to: input.to,
        replyTo: config.replyTo,
        subject,
        text,
        html
      });
      return { sent: true, messageId: info.messageId };
    } catch (error) {
      return { sent: false, error: error instanceof Error ? error.message : 'Failed to send email' };
    }
  }

  async sendVerificationEmail(input: VerificationEmailInput): Promise<MailSendResult> {
    if (!this.isConfigured()) {
      return { sent: false, error: 'SMTP server is not configured' };
    }
    try {
      const { transporter, config } = this.getTransporter();
      const { subject, text, html } = renderVerificationEmail(input);
      const info = await transporter.sendMail({
        from: config.from,
        to: input.to,
        replyTo: config.replyTo,
        subject,
        text,
        html
      });
      return { sent: true, messageId: info.messageId };
    } catch (error) {
      return { sent: false, error: error instanceof Error ? error.message : 'Failed to send verification email' };
    }
  }

  async sendPasswordResetOtpEmail(input: PasswordResetOtpInput): Promise<MailSendResult> {
    if (!this.isConfigured()) {
      return { sent: false, error: 'SMTP server is not configured' };
    }
    const websiteUrl = (input.websiteUrl || defaultWebsiteUrl()).replace(/\/+$/, '');
    const subject = `${input.otp} is your NEXUS LMS Password Reset OTP`;
    const text = [
      `Hello ${input.name},`,
      '',
      `Use this 4-digit OTP to reset your NEXUS LMS password:`,
      '',
      `OTP: ${input.otp}`,
      '',
      `This OTP is valid for 10 minutes. Do not share this code with anyone.`,
      `If you did not request a password reset, you can safely ignore this email.`,
      '',
      `Website: ${websiteUrl}`,
      '— NEXUS LMS Team'
    ].join('\n');
    const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="background:#0f5132;padding:20px 24px;color:#ffffff;">
        <div style="font-size:18px;font-weight:700;">NEXUS LMS</div>
        <div style="font-size:12px;opacity:0.9;">GIET Polytechnic College · Password Reset</div>
      </td>
    </tr>
    <tr>
      <td style="padding:26px;text-align:center;">
        <p style="margin:0 0 12px;font-size:15px;text-align:left;">Hello <strong>${escapeHtml(input.name)}</strong>,</p>
        <p style="margin:0 0 20px;font-size:14px;color:#334155;text-align:left;line-height:1.5;">
          Enter the 4-digit verification code below to reset your password. This code expires in <strong>10 minutes</strong>.
        </p>
        <div style="display:inline-block;background:#ecfdf5;border:2px dashed #0f5132;border-radius:12px;padding:16px 34px;font-size:34px;font-weight:800;letter-spacing:10px;color:#065f46;font-family:'Segoe UI',Roboto,monospace;">
          ${escapeHtml(input.otp)}
        </div>
        <p style="margin:20px 0 8px;font-size:12px;color:#64748b;text-align:left;">
          Never share this OTP with anyone. If you did not request a password reset, ignore this email.
        </p>
        <p style="margin:0;font-size:12px;color:#64748b;text-align:left;">
          Website: <a href="${escapeHtml(websiteUrl)}" style="color:#0f5132;font-weight:600;text-decoration:none;">${escapeHtml(websiteUrl)}</a>
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;
    try {
      const { transporter, config } = this.getTransporter();
      const info = await transporter.sendMail({
        from: config.from,
        to: input.to,
        replyTo: config.replyTo,
        subject,
        text,
        html
      });
      return { sent: true, messageId: info.messageId };
    } catch (error) {
      return { sent: false, error: error instanceof Error ? error.message : 'Failed to send OTP email' };
    }
  }

  async sendNoticeEmail(input: NoticeEmailInput): Promise<MailSendResult> {
    if (!this.isConfigured()) {
      return { sent: false, error: 'SMTP server is not configured' };
    }
    const websiteUrl = (input.websiteUrl || defaultWebsiteUrl()).replace(/\/+$/, '');
    const targetUrl = `${websiteUrl}${input.linkPath?.startsWith('/') ? input.linkPath : '/notices'}`;
    const typeLabel = input.noticeType.replace(/_/g, ' ');
    const subject = `[NEXUS LMS · ${typeLabel}] ${input.title}`;
    const text = [
      `Hello ${input.name},`,
      '',
      `New ${typeLabel} on NEXUS LMS:`,
      `${input.title}`,
      '',
      input.body,
      '',
      `Open notice: ${targetUrl}`,
      `Website: ${websiteUrl}`,
      '',
      '— NEXUS LMS Team'
    ].join('\n');
    const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="background:#0f5132;padding:18px 24px;color:#ffffff;">
        <div style="font-size:18px;font-weight:700;">NEXUS LMS</div>
        <div style="font-size:12px;opacity:0.9;">GIET Polytechnic College · ${escapeHtml(typeLabel)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <p style="margin:0 0 8px;font-size:14px;color:#475569;">Hello <strong>${escapeHtml(input.name)}</strong>,</p>
        <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${escapeHtml(input.title)}</h2>
        <div style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;white-space:pre-line;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;">${escapeHtml(input.body)}</div>
        <div style="text-align:center;margin:18px 0;">
          <a href="${escapeHtml(targetUrl)}" style="display:inline-block;background:#0f5132;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:8px;">
            View on NEXUS LMS
          </a>
        </div>
        <p style="margin:0;font-size:12px;color:#64748b;text-align:center;">
          Website: <a href="${escapeHtml(websiteUrl)}" style="color:#0f5132;font-weight:600;text-decoration:none;">${escapeHtml(websiteUrl)}</a>
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;
    try {
      const { transporter, config } = this.getTransporter();
      const info = await transporter.sendMail({
        from: config.from,
        to: input.to,
        replyTo: config.replyTo,
        subject,
        text,
        html
      });
      return { sent: true, messageId: info.messageId };
    } catch (error) {
      return { sent: false, error: error instanceof Error ? error.message : 'Failed to send notice email' };
    }
  }

  async sendBulkNoticeEmails(items: NoticeEmailInput[]): Promise<BulkMailSummary> {
    if (!items.length || !this.isConfigured()) {
      return { sentCount: 0, failedCount: 0, skippedCount: items.length, errors: [] };
    }
    let sentCount = 0;
    let failedCount = 0;
    const errors: Array<{ to: string; error: string }> = [];
    for (const item of items) {
      const res = await this.sendNoticeEmail(item);
      if (res.sent) sentCount += 1;
      else {
        failedCount += 1;
        if (errors.length < 10) errors.push({ to: item.to, error: res.error || 'Unknown error' });
      }
    }
    return { sentCount, failedCount, skippedCount: 0, errors };
  }

  async sendAccountUpdatedEmail(input: AccountUpdatedEmailInput): Promise<MailSendResult> {
    if (!this.isConfigured()) {
      return { sent: false, error: 'SMTP server is not configured' };
    }
    const websiteUrl = (input.websiteUrl || defaultWebsiteUrl()).replace(/\/+$/, '');
    const heading = input.heading || 'Account Information Updated';
    const subject = `NEXUS LMS — ${heading}`;
    const changeLines = input.changes.map(c => `${c.label}: ${c.value}`);
    const text = [
      `Hello ${input.name},`,
      '',
      input.summary,
      '',
      ...(changeLines.length ? ['--- Updated Details ---', ...changeLines, ''] : []),
      `Portal: ${websiteUrl}/login`,
      `Website: ${websiteUrl}`,
      '',
      'If you did not authorize this change, please contact your department HOD immediately.',
      '— NEXUS LMS Team'
    ].join('\n');
    const htmlRows = input.changes
      .map(
        c => `
      <tr>
        <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;color:#475569;font-size:13px;font-weight:600;width:38%;background:#f8fafc;">${escapeHtml(c.label)}</td>
        <td style="padding:10px 14px;border-bottom:1px solid #e5e7eb;color:#0f172a;font-size:14px;font-family:'Segoe UI',Roboto,monospace;word-break:break-word;">${escapeHtml(c.value)}</td>
      </tr>`
      )
      .join('');
    const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="background:#0f5132;padding:18px 24px;color:#ffffff;">
        <div style="font-size:18px;font-weight:700;">NEXUS LMS</div>
        <div style="font-size:12px;opacity:0.9;">GIET Polytechnic College · ${escapeHtml(heading)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <p style="margin:0 0 10px;font-size:15px;">Hello <strong>${escapeHtml(input.name)}</strong>,</p>
        <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#334155;">${escapeHtml(input.summary)}</p>
        ${htmlRows ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;overflow:hidden;margin-bottom:18px;">${htmlRows}</table>` : ''}
        <div style="text-align:center;margin:18px 0;">
          <a href="${escapeHtml(websiteUrl)}/login" style="display:inline-block;background:#0f5132;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:8px;">
            Open NEXUS LMS
          </a>
        </div>
        <p style="margin:0 0 6px;font-size:12px;color:#64748b;">If you did not authorize this change, please contact your department HOD immediately.</p>
        <p style="margin:0;font-size:12px;color:#64748b;">Website: <a href="${escapeHtml(websiteUrl)}" style="color:#0f5132;font-weight:600;text-decoration:none;">${escapeHtml(websiteUrl)}</a></p>
      </td>
    </tr>
  </table>
</body>
</html>`;
    try {
      const { transporter, config } = this.getTransporter();
      const info = await transporter.sendMail({
        from: config.from,
        to: input.to,
        replyTo: config.replyTo,
        subject,
        text,
        html
      });
      return { sent: true, messageId: info.messageId };
    } catch (error) {
      return { sent: false, error: error instanceof Error ? error.message : 'Failed to send account update email' };
    }
  }

  async sendTestEmail(to: string, actorName: string): Promise<MailSendResult> {
    if (!this.isConfigured()) {
      return { sent: false, error: 'SMTP server is not configured' };
    }
    try {
      const { transporter, config } = this.getTransporter();
      const now = new Date().toISOString();
      const info = await transporter.sendMail({
        from: config.from,
        to,
        replyTo: config.replyTo,
        subject: 'NEXUS LMS SMTP Test Email',
        text: `Hello,\n\nThis is a test email from NEXUS LMS triggered by ${actorName} at ${now}.\nYour SMTP server is configured correctly and ready for credential sharing.\n\n— NEXUS LMS`,
        html: `<div style="font-family:'Segoe UI',Roboto,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:10px;">
          <h2 style="margin:0 0 8px;color:#0f5132;">NEXUS LMS SMTP Verified</h2>
          <p style="margin:0 0 12px;color:#334155;font-size:14px;">This test email was triggered by <strong>${escapeHtml(actorName)}</strong> at ${escapeHtml(now)}.</p>
          <p style="margin:0;color:#475569;font-size:13px;">Your SMTP mail server is configured correctly and ready to deliver account credentials.</p>
        </div>`
      });
      return { sent: true, messageId: info.messageId };
    } catch (error) {
      return { sent: false, error: error instanceof Error ? error.message : 'Failed to send test email' };
    }
  }

  async sendBulkCredentials(items: CredentialEmailInput[]): Promise<BulkMailSummary> {
    if (!items.length) return { sentCount: 0, failedCount: 0, skippedCount: 0, errors: [] };
    if (!this.isConfigured()) {
      return { sentCount: 0, failedCount: 0, skippedCount: items.length, errors: [] };
    }
    let sentCount = 0;
    let failedCount = 0;
    const errors: Array<{ to: string; error: string }> = [];

    for (const item of items) {
      const result = await this.sendCredentialEmail(item);
      if (result.sent) {
        sentCount += 1;
      } else {
        failedCount += 1;
        if (errors.length < 10) errors.push({ to: item.to, error: result.error || 'Unknown error' });
      }
    }
    return { sentCount, failedCount, skippedCount: 0, errors };
  }
}
