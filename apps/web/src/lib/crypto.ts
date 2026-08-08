import {
  bufToB64,
  b64ToBuf,
  asBuf,
  te,
  td,
  encryptDmMessage,
  decryptDmMessage,
  encryptDmBlob,
  decryptDmBlob,
} from "./e2ee";

export {
  encryptDmMessage as encryptMessage,
  decryptDmMessage,
  encryptDmBlob,
  decryptDmBlob,
};

/** Group: PBKDF2(passphrase, salt=chat-scoped) → AES-GCM. Key never sent to server. */
export async function importGroupKey(passphrase: string, chatId: string): Promise<CryptoKey> {
  const salt = te.encode(`logos-group:${chatId}`);
  const base = await crypto.subtle.importKey("raw", te.encode(passphrase), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: asBuf(salt), iterations: 210_000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptWithGroupKey(text: string, passphrase: string, chatId: string) {
  const key = await importGroupKey(passphrase, chatId);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, te.encode(text));
  return { ciphertext: bufToB64(ct), nonce: bufToB64(nonce), keyEnvelope: "GROUP" as const };
}

export async function decryptWithGroupKey(
  ciphertext: string,
  nonce: string,
  passphrase: string,
  chatId: string,
) {
  const key = await importGroupKey(passphrase, chatId);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asBuf(b64ToBuf(nonce)) },
    key,
    asBuf(b64ToBuf(ciphertext)),
  );
  return td.decode(pt);
}

export function generateGroupPassphrase() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return bufToB64(bytes).replace(/[+/=]/g, "").slice(0, 32);
}

const GROUP_KEY_PREFIX = "group-key:";

/** sessionStorage — cleared when tab closes (safer than localStorage). */
export function setGroupKeyCache(chatId: string, passphrase: string) {
  sessionStorage.setItem(GROUP_KEY_PREFIX + chatId, passphrase);
}

export function getGroupKeyCache(chatId: string) {
  return (
    sessionStorage.getItem(GROUP_KEY_PREFIX + chatId) ??
    localStorage.getItem(GROUP_KEY_PREFIX + chatId)
  );
}

export function clearGroupKeyCache(chatId: string) {
  sessionStorage.removeItem(GROUP_KEY_PREFIX + chatId);
  localStorage.removeItem(GROUP_KEY_PREFIX + chatId);
}

function canvasToImageBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (webp) => {
        if (webp) return resolve(webp);
        canvas.toBlob(
          (jpeg) => (jpeg ? resolve(jpeg) : reject(new Error("Не удалось сжать изображение"))),
          "image/jpeg",
          quality,
        );
      },
      "image/webp",
      quality,
    );
  });
}

export async function compressImageToWebP(
  file: File,
  maxWidth = 1600,
  quality = 0.82,
): Promise<Blob> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    bitmap = null;
  }

  if (bitmap) {
    const scale = Math.min(1, maxWidth / bitmap.width);
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return canvasToImageBlob(canvas, quality);
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Не удалось прочитать изображение"));
      el.src = url;
    });
    const scale = Math.min(1, maxWidth / img.naturalWidth);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
    return canvasToImageBlob(canvas, quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Group media: AES key stays client-side; only ciphertext uploaded. */
export async function encryptGroupBlob(
  blob: Blob,
  passphrase: string,
  chatId: string,
): Promise<{ encrypted: Blob; mediaKey: string; nonce: string }> {
  const key = await importGroupKey(passphrase, chatId);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const data = await blob.arrayBuffer();
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, data);
  // mediaKey for groups is just the nonce marker; content key is the group key
  return {
    encrypted: new Blob([ct], { type: "application/octet-stream" }),
    mediaKey: `GROUP:${bufToB64(nonce)}`,
    nonce: bufToB64(nonce),
  };
}

export async function decryptGroupBlob(
  encrypted: ArrayBuffer,
  mediaKey: string,
  passphrase: string,
  chatId: string,
  mime = "image/webp",
): Promise<string> {
  const key = await importGroupKey(passphrase, chatId);
  let nonceB64 = mediaKey.startsWith("GROUP:") ? mediaKey.slice(6) : mediaKey;
  if (mediaKey.includes(":") && !mediaKey.startsWith("GROUP:")) {
    // legacy rawKey:nonce
    const parts = mediaKey.split(":");
    nonceB64 = parts[1] ?? parts[0]!;
  }
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asBuf(b64ToBuf(nonceB64)) },
    key,
    encrypted,
  );
  return URL.createObjectURL(new Blob([pt], { type: mime }));
}
