import type { Env } from "../env";
import { isLocalEnvironment } from "./runtime-env";

const AES_GCM_IV_BYTES = 12;
const AES_KEY_BYTES = 32;
const CIPHERTEXT_PREFIX = "v1";

let ephemeralDevEncryptionKey: string | null = null;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Resolve a chave AES-256 (32 bytes em base64) para criptografia de `cardToken`.
 * Fora do ambiente local (`isLocalEnvironment === false`), falha fechada se
 * `ENCRYPTION_KEY` não estiver definida.
 */
export function resolveEncryptionKey(
  env: Pick<Env, "ENCRYPTION_KEY" | "ENVIRONMENT" | "BETTER_AUTH_URL">
): string {
  const configured = env.ENCRYPTION_KEY?.trim();
  if (configured) {
    return configured;
  }

  if (!isLocalEnvironment(env)) {
    throw new Error(
      "ENCRYPTION_KEY é obrigatória fora do ambiente local (defina via `wrangler secret put ENCRYPTION_KEY`)."
    );
  }

  if (!ephemeralDevEncryptionKey) {
    console.warn(
      "[crypto] ENCRYPTION_KEY não definida; usando chave AES-256 efêmera (apenas dev local)."
    );
    const keyBytes = new Uint8Array(AES_KEY_BYTES);
    crypto.getRandomValues(keyBytes);
    ephemeralDevEncryptionKey = bytesToBase64(keyBytes);
  }
  return ephemeralDevEncryptionKey;
}

async function importAesKey(keyBase64: string): Promise<CryptoKey> {
  let rawKey: Uint8Array<ArrayBuffer>;
  try {
    rawKey = base64ToBytes(keyBase64.trim());
  } catch {
    throw new Error("ENCRYPTION_KEY inválida: esperado base64 de 32 bytes.");
  }

  if (rawKey.byteLength !== AES_KEY_BYTES) {
    throw new Error(
      `ENCRYPTION_KEY inválida: esperado 32 bytes (256 bits), recebido ${rawKey.byteLength}.`
    );
  }

  return crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Criptografa `cardToken` usando AES-256-GCM com IV aleatório de 12 bytes.
 * Formato: `v1.<base64(iv)>.<base64(ciphertext+tag)>`.
 */
export async function encryptCardToken(
  plaintext: string,
  keyBase64: string
): Promise<string> {
  if (!plaintext) {
    throw new Error("cardToken vazio não pode ser criptografado.");
  }
  const key = await importAesKey(keyBase64);
  const iv = new Uint8Array(new ArrayBuffer(AES_GCM_IV_BYTES));
  crypto.getRandomValues(iv);

  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoded
  );

  return `${CIPHERTEXT_PREFIX}.${bytesToBase64(iv)}.${bytesToBase64(
    new Uint8Array(encrypted)
  )}`;
}

/**
 * Descriptografa `cardToken` produzido por `encryptCardToken`.
 */
export async function decryptCardToken(
  ciphertext: string,
  keyBase64: string
): Promise<string> {
  const parts = ciphertext.split(".");
  if (parts.length !== 3 || parts[0] !== CIPHERTEXT_PREFIX) {
    throw new Error("Formato de cardToken criptografado inválido.");
  }

  const key = await importAesKey(keyBase64);
  const iv = base64ToBytes(parts[1]!);
  if (iv.byteLength !== AES_GCM_IV_BYTES) {
    throw new Error("IV inválido no cardToken criptografado.");
  }
  const data = base64ToBytes(parts[2]!);

  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    data
  );

  return new TextDecoder().decode(decrypted);
}

/**
 * Gera HMAC-SHA256 em Base64 usando WebCrypto.
 */
export async function hmacSha256Base64(
  message: string,
  secret: string
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return bytesToBase64(new Uint8Array(signature));
}

/**
 * Gera SHA-256 em hexadecimal minúsculo usando WebCrypto.
 */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  );
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Comparação em tempo constante entre duas strings ou buffers.
 */
export function timingSafeEqual(
  a: string | Uint8Array,
  b: string | Uint8Array
): boolean {
  const bytesA = typeof a === "string" ? new TextEncoder().encode(a) : a;
  const bytesB = typeof b === "string" ? new TextEncoder().encode(b) : b;

  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    const va = i < bytesA.length ? bytesA[i]! : 0;
    const vb = i < bytesB.length ? bytesB[i]! : 0;
    diff |= va ^ vb;
  }
  return diff === 0;
}
