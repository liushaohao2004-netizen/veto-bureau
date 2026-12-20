import { MAX_FEN } from './conversion.ts';
import { crc32 } from './crc32.ts';

export const categoryCodes = ['home', 'tech', 'food', 'wear', 'hobby', 'other'] as const;
export type Category = typeof categoryCodes[number];
export function isCategory(value: unknown): value is Category {
  return categoryCodes.some(category => category === value);
}

export interface RequestData {
  kind: 'request';
  requestId: string;
  createdMs: number;
  title: string;
  priceFen: number;
  category: Category;
  reason: string;
}

export interface ReplyData {
  kind: 'reply';
  requestId: string;
  requestCrc: string;
  decision: 'vetoed' | 'approved';
  comment: string;
}

type Payload = RequestData | ReplyData;
export type Message = Payload & { crc: string };

const errors = {
  missing: '没找到请示折或批复单，请粘贴完整口令。',
  version: '口令版本不兼容，请更新后再试。',
  truncated: '口令不完整，请重新复制整条消息。',
  checksum: '口令校验失败，请对方再发一次。',
  invalid: '口令里的折子信息有误，请核对后重发。',
  size: '消息太长，请单独复制一条口令。',
};

export class ProtocolError extends Error {
  readonly code: keyof typeof errors;
  constructor(code: keyof typeof errors) {
    super(errors[code]);
    this.code = code;
  }
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const encoder = new TextEncoder();
const headers = { request: '【剁手请示折】', reply: '【剁手批复单】' };
const prefixes = { request: encoder.encode('Q1:'), reply: encoder.encode('R1:') };

function base64url(bytes: Uint8Array) {
  let bits = 0;
  let buffer = 0;
  let text = '';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      text += alphabet[(buffer >>> bits) & 63];
    }
  }
  if (bits) text += alphabet[(buffer << (6 - bits)) & 63];
  return text;
}

export function decodeBase64url(payload: string): Uint8Array {
  const length = Math.floor(payload.length * 6 / 8);
  if (length > 1024) throw new ProtocolError('size');
  if (payload.length % 4 === 1) throw new ProtocolError('truncated');
  const bytes = new Uint8Array(length);
  let bits = 0;
  let buffer = 0;
  let index = 0;
  for (const char of payload) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) throw new ProtocolError('invalid');
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (buffer >>> bits) & 255;
    }
  }
  if (buffer & ((1 << bits) - 1)) throw new ProtocolError('invalid');
  return bytes;
}

export function requestIdFromBytes(bytes: Uint8Array): string {
  if (bytes.length !== 12) throw new ProtocolError('invalid');
  return base64url(bytes);
}

export function cleanText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && Array.from(value).length <= limit
    && !/[\u0000-\u001F\u007F-\u009F\u2028-\u202E\u2066-\u2069\uD800-\uDFFF]/u.test(value);
}

// Both incoming and outgoing arrays pass through the same validation.
function fromFields(kind: Payload['kind'], data: unknown): Payload {
  if (!Array.isArray(data)) throw new ProtocolError('invalid');
  const [requestId] = data;
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(requestId)) {
    throw new ProtocolError('invalid');
  }
  if (kind === 'request') {
    const [, createdMs, title, priceFen, category, reason] = data;
    if (data.length !== 6 || !Number.isSafeInteger(createdMs)
      || createdMs < 0 || createdMs >= Date.UTC(10000, 0, 1) - 8 * 3600000
      || !cleanText(title, 60) || !title.trim()
      || !Number.isInteger(priceFen) || priceFen < 1 || priceFen > MAX_FEN
      || !isCategory(category) || !cleanText(reason, 120)) {
      throw new ProtocolError('invalid');
    }
    return { kind, requestId, createdMs, title, priceFen, category, reason };
  }
  const [, requestCrc, verdict, comment] = data;
  if (kind !== 'reply' || data.length !== 4 || typeof requestCrc !== 'string'
    || !/^[a-f0-9]{8}$/.test(requestCrc) || (verdict !== 'V' && verdict !== 'A')
    || !cleanText(comment, 120)) {
    throw new ProtocolError('invalid');
  }
  return { kind, requestId, requestCrc, decision: verdict === 'V' ? 'vetoed' : 'approved', comment };
}

function checksum(kind: Payload['kind'], bytes: Uint8Array) {
  return crc32(prefixes[kind], bytes).toString(16).padStart(8, '0');
}

function encodeBody(data: Payload) {
  const fields = data.kind === 'request'
    ? [data.requestId, data.createdMs, data.title, data.priceFen, data.category, data.reason]
    : [data.requestId, data.requestCrc,
      data.decision === 'vetoed' ? 'V' : data.decision === 'approved' ? 'A' : null, data.comment];
  fromFields(data.kind, fields);
  const bytes = encoder.encode(JSON.stringify(fields));
  if (bytes.length > 1024) throw new ProtocolError('size');
  return base64url(bytes) + '.' + checksum(data.kind, bytes);
}

export function encodeMessage(data: Payload): string {
  return headers[data.kind] + 'v1:' + encodeBody(data);
}

export function encodeQrMessage(data: Payload): string {
  return (data.kind === 'request' ? 'Q1:' : 'R1:') + encodeBody(data);
}

function decode(kind: Payload['kind'], text: string, exact = false): Message {
  if (/^v\d+:/.test(text) && !text.startsWith('v1:')) throw new ProtocolError('version');
  const match = /^v1:([a-zA-Z0-9_-]+)\.([0-9a-f]{8})/.exec(text);
  if (!match) throw new ProtocolError('truncated');
  if (exact && match[0].length !== text.length) throw new ProtocolError('invalid');
  const bytes = decodeBase64url(match[1]!);
  const crc = match[2]!;
  if (checksum(kind, bytes) !== crc) throw new ProtocolError('checksum');

  // decodeURIComponent rejects malformed UTF-8 on Hermes as well as Node.
  let fields: unknown;
  try {
    const escaped = Array.from(bytes, byte => '%' + byte.toString(16).padStart(2, '0')).join('');
    fields = JSON.parse(decodeURIComponent(escaped));
  } catch {
    throw new ProtocolError('invalid');
  }
  return { ...fromFields(kind, fields), crc };
}

// QR carries exactly one complete message. Legacy pastes can also contain WeChat quotes.
export function parseQrOrText(input: string): Message {
  if (input.length > 8192) throw new ProtocolError('size');
  const text = input.trim();
  if (/^[QR]\d+:/.test(text)) {
    return decode(text[0] === 'Q' ? 'request' : 'reply', 'v' + text.slice(1), true);
  }
  const messages = parseMessages(text);
  if (messages.length !== 1) throw new ProtocolError('size');
  return messages[0]!;
}

export function parseMessages(input: string): Message[] {
  if (input.length > 8192 || encoder.encode(input).length > 8192) throw new ProtocolError('size');
  const parts = input.replace(/\s/g, '').split(/(【剁手(?:请示折|批复单)】)/);
  const messages: Message[] = [];
  let failure = new ProtocolError('missing');
  for (let index = 1; index < parts.length; index += 2) {
    const kind = parts[index] === headers.request ? 'request' : 'reply';
    try {
      messages.push(decode(kind, parts[index + 1] ?? ''));
    } catch (error) {
      if (!(error instanceof ProtocolError)) throw error;
      failure = error;
    }
  }
  if (!messages.length) throw failure;
  return messages;
}
