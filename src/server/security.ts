import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { QueryClient } from './db';
import type { Role } from './types';

export const USER_NAME_REGEX = /^[A-Za-z]+(?:[ .'-]+[A-Za-z]+)*\.?$/;
export const MOBILE_NUMBER_REGEX = /^(?:\+?[0-9]{7,15})?$/;
export const STRUCTURED_STUDENT_PIN_REGEX = /^(\d{2})(\d{3})-([A-Za-z]{2,8})-(\d{1,4})$/;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const EMPLOYEE_ROLE_PREFIX: Record<Role, string> = {
  ADMIN: 'ADM',
  PRINCIPAL: 'PRN',
  VICE_PRINCIPAL: 'VP',
  HOD: 'HOD',
  LECTURER: 'LEC',
  LAB_TECHNICIAN: 'LAB',
  STUDENT: 'STU'
};

export function normalizeLettersOnlyName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 2 || cleaned.length > 100 || !USER_NAME_REGEX.test(cleaned)) {
    throw new BadRequestException('Name must contain alphabetic characters only (letters, spaces, dots, apostrophes, or hyphens)');
  }
  return cleaned;
}

export const lettersOnlyNameSchema = z.string().trim().min(2).max(100).transform((value, ctx) => {
  const cleaned = value.replace(/\s+/g, ' ');
  if (!USER_NAME_REGEX.test(cleaned)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Name must contain alphabetic characters only (no numbers or special characters)'
    });
    return z.NEVER;
  }
  return cleaned;
});

export function normalizeMobileNumber(raw?: string | null): string | null {
  if (raw === undefined || raw === null) return null;
  const compact = raw.trim().replace(/[\s()-]+/g, '');
  if (!compact) return null;
  if (!MOBILE_NUMBER_REGEX.test(compact)) {
    throw new BadRequestException('Enter a valid mobile number (7 to 15 digits, optional + country code)');
  }
  return compact;
}

export const mobileInputSchema = z.union([z.string(), z.null()]).optional().transform((value, ctx) => {
  if (value === undefined || value === null) return null;
  const compact = value.trim().replace(/[\s()-]+/g, '');
  if (!compact) return null;
  if (!MOBILE_NUMBER_REGEX.test(compact)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Enter a valid mobile number (7 to 15 digits, optional + country code)'
    });
    return z.NEVER;
  }
  return compact;
});

export type ParsedStudentPin = {
  normalizedPin: string;
  structured: boolean;
  joinedYear: string | null;
  joinedYearShort: string | null;
  collegeCode: string | null;
  branchCode: string | null;
  pinNumber: string | null;
};

export function parseStudentPin(rawPin: string): ParsedStudentPin {
  const cleaned = rawPin.trim().toUpperCase();
  const match = cleaned.match(STRUCTURED_STUDENT_PIN_REGEX);
  if (!match) {
    return {
      normalizedPin: cleaned,
      structured: false,
      joinedYear: null,
      joinedYearShort: null,
      collegeCode: null,
      branchCode: null,
      pinNumber: null
    };
  }
  const [, yearTwoDigits, collegeCode, branchRaw, serialRaw] = match;
  const branchCode = branchRaw.toUpperCase();
  const pinNumber = serialRaw.padStart(3, '0');
  return {
    normalizedPin: `${yearTwoDigits}${collegeCode}-${branchCode}-${pinNumber}`,
    structured: true,
    joinedYear: `20${yearTwoDigits}`,
    joinedYearShort: yearTwoDigits,
    collegeCode,
    branchCode,
    pinNumber
  };
}

function encryptionKey(): Buffer {
  const raw = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || process.env.JWT_ACCESS_SECRET;
  if (!raw) throw new ServiceUnavailableException('Encryption key is not configured');
  if (/^[0-9a-f]{64}$/i.test(raw.trim())) return Buffer.from(raw.trim(), 'hex');
  return createHash('sha256').update(raw).digest();
}

export function encryptSecret(plaintext: string): string {
  const key = encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) throw new ServiceUnavailableException('Encrypted payload format is invalid');
  const [ivB64, tagB64, dataB64] = parts;
  try {
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new ServiceUnavailableException('Encrypted data decryption failed on server');
  }
}

export function encryptUserProfilePayload(fields: {
  name: string;
  email: string;
  mobile?: string | null;
  pin?: string | null;
  employeeId?: string | null;
  roles?: string[];
}): string {
  return encryptSecret(
    JSON.stringify({
      name: fields.name,
      email: fields.email,
      mobile: fields.mobile ?? null,
      pin: fields.pin ?? null,
      employeeId: fields.employeeId ?? null,
      roles: fields.roles ?? [],
      updatedAt: new Date().toISOString()
    })
  );
}

export async function nextEmployeeIdForRole(
  client: QueryClient,
  role: Role,
  reserved = new Set<string>()
): Promise<string> {
  const prefix = `GIET-${EMPLOYEE_ROLE_PREFIX[role] ?? 'STF'}-`;
  const existing = await client.queryAll<{ employeeId: string }>(
    `SELECT "employeeId" FROM "User" WHERE "employeeId" LIKE $1`,
    [`${prefix}%`]
  );
  let maxSeq = 0;
  const matcher = new RegExp(`^${prefix}(\\d+)$`, 'i');
  for (const row of existing) {
    const m = row.employeeId.match(matcher);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }
  for (const used of reserved) {
    const m = used.match(matcher);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }
  let candidateNum = maxSeq + 1;
  while (true) {
    const candidate = `${prefix}${String(candidateNum).padStart(3, '0')}`;
    if (!reserved.has(candidate.toLowerCase())) {
      const clash = await client.queryOne<{ id: string }>(
        `SELECT "id" FROM "User" WHERE LOWER(COALESCE("employeeId", '')) = $1 LIMIT 1`,
        [candidate.toLowerCase()]
      );
      if (!clash) {
        reserved.add(candidate.toLowerCase());
        return candidate;
      }
    }
    candidateNum += 1;
  }
}

export function generateBase32Secret(byteLength = 20): string {
  const bytes = randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function buildOtpAuthUri(accountName: string, secret: string, issuer = 'NEXUS LMS'): string {
  const label = `${issuer}:${accountName}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30'
  });
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}

export async function generateTotpQr(otpauthUri: string): Promise<{ qrDataUrl: string; qrSvg: string }> {
  const [qrDataUrl, qrSvg] = await Promise.all([
    QRCode.toDataURL(otpauthUri, { width: 220, margin: 2, errorCorrectionLevel: 'M' }),
    QRCode.toString(otpauthUri, { type: 'svg', width: 220, margin: 2, errorCorrectionLevel: 'M' })
  ]);
  return { qrDataUrl, qrSvg };
}

export function generateTotpCode(secret: string, timestampMs = Date.now(), stepSeconds = 30, digits = 6): string {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac('sha1', decodeBase32(secret)).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    (((hmac[offset] & 0x7f) << 24)
      | ((hmac[offset + 1] & 0xff) << 16)
      | ((hmac[offset + 2] & 0xff) << 8)
      | (hmac[offset + 3] & 0xff)) % Math.pow(10, digits);
  return String(codeInt).padStart(digits, '0');
}

export function verifyTotpCode(secret: string, rawCode: string, windowSteps = 1, timestampMs = Date.now()): boolean {
  const cleanCode = rawCode.trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return false;
  const expectedBuf = Buffer.from(cleanCode, 'utf8');
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = generateTotpCode(secret, timestampMs + delta * 30_000);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}
