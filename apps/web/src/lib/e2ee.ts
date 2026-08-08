/**
 * Real E2EE: ECDH P-256 keypairs.
 * Private key never leaves the device (IndexedDB, wrapped with PBKDF2 from account password).
 * Server only sees ciphertext + ECDH-wrapped message keys.
 */

const te = new TextEncoder();
const td = new TextDecoder();
const DB_NAME = "logos-e2ee";
const STORE = "keys";
const PBKDF2_ITERATIONS = 310_000;

export type WrappedPrivateBlob = {
  salt: string;
  iv: string;
  ct: string;
  iterations: number;
};

export type StoredIdentity = {
  userId: string;
  publicKeySpki: string;
  wrappedPrivate: WrappedPrivateBlob;
};

type SessionKeys = {
  userId: string;
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  publicKeySpki: string;
};

let session: SessionKeys | null = null;

function bufToB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s);
}

function b64ToBuf(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Satisfy Web Crypto BufferSource typing under TS 5.x lib DOM. */
function asBuf(u: Uint8Array): BufferSource {
  return u as unknown as BufferSource;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "userId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(userId: string): Promise<StoredIdentity | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(userId);
    req.onsuccess = () => resolve((req.result as StoredIdentity) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(row: StoredIdentity): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deriveWrapKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", te.encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: asBuf(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function generateAndStoreIdentity(
  userId: string,
  password: string,
): Promise<{ publicKeySpki: string }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const spki = await crypto.subtle.exportKey("spki", pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const wrapKey = await deriveWrapKey(password, salt);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapKey, pkcs8);
  const publicKeySpki = bufToB64(spki);
  await idbPut({
    userId,
    publicKeySpki,
    wrappedPrivate: {
      salt: bufToB64(salt),
      iv: bufToB64(iv),
      ct: bufToB64(ct),
      iterations: PBKDF2_ITERATIONS,
    },
  });
  session = {
    userId,
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    publicKeySpki,
  };
  return { publicKeySpki };
}

export async function unlockIdentity(userId: string, password: string): Promise<boolean> {
  const row = await idbGet(userId);
  if (!row) return false;
  try {
    const wrapKey = await deriveWrapKey(password, b64ToBuf(row.wrappedPrivate.salt));
    const pkcs8 = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asBuf(b64ToBuf(row.wrappedPrivate.iv)) },
      wrapKey,
      asBuf(b64ToBuf(row.wrappedPrivate.ct)),
    );
    const privateKey = await crypto.subtle.importKey(
      "pkcs8",
      pkcs8,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    );
    const publicKey = await crypto.subtle.importKey(
      "spki",
      asBuf(b64ToBuf(row.publicKeySpki)),
      { name: "ECDH", namedCurve: "P-256" },
      true,
      [],
    );
    session = { userId, privateKey, publicKey, publicKeySpki: row.publicKeySpki };
    return true;
  } catch {
    return false;
  }
}

export async function hasStoredIdentity(userId: string): Promise<boolean> {
  return Boolean(await idbGet(userId));
}

export function isE2eeUnlocked(userId?: string): boolean {
  if (!session) return false;
  if (userId && session.userId !== userId) return false;
  return true;
}

export function lockE2ee(): void {
  session = null;
}

export function getSessionPublicSpki(): string | null {
  return session?.publicKeySpki ?? null;
}

export async function importPeerPublicKey(spkiB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "spki",
    asBuf(b64ToBuf(spkiB64)),
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
}

async function deriveMsgWrapKey(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
): Promise<CryptoKey> {
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
  const hkdfBase = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32),
      info: te.encode("logos-e2ee-wrap-v1"),
    },
    hkdfBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function wrapRawKey(
  rawAes: ArrayBuffer,
  privateKey: CryptoKey,
  peerPublic: CryptoKey,
): Promise<{ iv: string; ct: string }> {
  const wrapKey = await deriveMsgWrapKey(privateKey, peerPublic);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrapKey, rawAes);
  return { iv: bufToB64(iv), ct: bufToB64(ct) };
}

async function unwrapRawKey(
  wrapped: { iv: string; ct: string },
  privateKey: CryptoKey,
  peerPublic: CryptoKey,
): Promise<ArrayBuffer> {
  const wrapKey = await deriveMsgWrapKey(privateKey, peerPublic);
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asBuf(b64ToBuf(wrapped.iv)) },
    wrapKey,
    asBuf(b64ToBuf(wrapped.ct)),
  );
}

type KeyEnvelopeV1 = {
  v: 1;
  senderPub: string;
  forRecipient: { iv: string; ct: string };
  forSender: { iv: string; ct: string };
};

function requireSession(): SessionKeys {
  if (!session) throw new Error("E2EE ключи заблокированы — введите пароль аккаунта");
  return session;
}

/** Encrypt DM: AES-GCM content + ECDH-wrapped key for peer and self. */
export async function encryptDmMessage(
  text: string,
  recipientPublicSpki: string,
): Promise<{ ciphertext: string; nonce: string; keyEnvelope: string }> {
  const me = requireSession();
  const peerPub = await importPeerPublicKey(recipientPublicSpki);
  const aes = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, te.encode(text));
  const raw = await crypto.subtle.exportKey("raw", aes);
  const envelope: KeyEnvelopeV1 = {
    v: 1,
    senderPub: me.publicKeySpki,
    forRecipient: await wrapRawKey(raw, me.privateKey, peerPub),
    forSender: await wrapRawKey(raw, me.privateKey, me.publicKey),
  };
  return {
    ciphertext: bufToB64(ct),
    nonce: bufToB64(nonce),
    keyEnvelope: JSON.stringify(envelope),
  };
}

export async function decryptDmMessage(
  ciphertext: string,
  nonceB64: string,
  keyEnvelope: string,
  myUserId: string,
  senderId: string,
): Promise<string> {
  const me = requireSession();
  // Legacy plaintext key (pre-E2EE) — refuse silently as undecryptable for security messaging
  if (!keyEnvelope.trim().startsWith("{")) {
    throw new Error("legacy");
  }
  const parsed = JSON.parse(keyEnvelope) as KeyEnvelopeV1 | { key?: string; v?: number };
  if (!("v" in parsed) || parsed.v !== 1 || !("senderPub" in parsed)) {
    if ("key" in parsed && parsed.key) throw new Error("legacy");
    throw new Error("unsupported envelope");
  }
  const env = parsed as KeyEnvelopeV1;

  const senderPub = await importPeerPublicKey(env.senderPub);
  let raw: ArrayBuffer;
  if (senderId === myUserId) {
    raw = await unwrapRawKey(env.forSender, me.privateKey, me.publicKey);
  } else {
    raw = await unwrapRawKey(env.forRecipient, me.privateKey, senderPub);
  }
  const aes = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, [
    "decrypt",
  ]);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asBuf(b64ToBuf(nonceB64)) },
    aes,
    asBuf(b64ToBuf(ciphertext)),
  );
  return td.decode(pt);
}

export async function encryptDmBlob(
  blob: Blob,
  recipientPublicSpki: string,
): Promise<{ encrypted: Blob; mediaKey: string; nonce: string }> {
  const me = requireSession();
  const peerPub = await importPeerPublicKey(recipientPublicSpki);
  const aes = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const data = await blob.arrayBuffer();
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, data);
  const raw = await crypto.subtle.exportKey("raw", aes);
  const envelope = {
    v: 1 as const,
    senderPub: me.publicKeySpki,
    forRecipient: await wrapRawKey(raw, me.privateKey, peerPub),
    forSender: await wrapRawKey(raw, me.privateKey, me.publicKey),
    mediaNonce: bufToB64(nonce),
  };
  return {
    encrypted: new Blob([ct], { type: "application/octet-stream" }),
    mediaKey: JSON.stringify(envelope),
    nonce: bufToB64(nonce),
  };
}

export async function decryptDmBlob(
  encrypted: ArrayBuffer,
  mediaKeyJson: string,
  _nonceB64: string,
  myUserId: string,
  senderId: string,
  mime = "image/webp",
): Promise<string> {
  const me = requireSession();
  if (!mediaKeyJson.trim().startsWith("{")) {
    throw new Error("legacy");
  }
  const env = JSON.parse(mediaKeyJson) as KeyEnvelopeV1 & { mediaNonce?: string };
  if (env.v !== 1 || !env.mediaNonce) throw new Error("unsupported");
  const senderPub = await importPeerPublicKey(env.senderPub);
  const raw =
    senderId === myUserId
      ? await unwrapRawKey(env.forSender, me.privateKey, me.publicKey)
      : await unwrapRawKey(env.forRecipient, me.privateKey, senderPub);
  const aes = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, [
    "decrypt",
  ]);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asBuf(b64ToBuf(env.mediaNonce)) },
    aes,
    encrypted,
  );
  return URL.createObjectURL(new Blob([pt], { type: mime }));
}

export { bufToB64, b64ToBuf, asBuf, te, td };
