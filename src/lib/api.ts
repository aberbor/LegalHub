// Centralized API helper storing session Bearer token strictly in memory
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'LegalHub');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const message = data?.error || `Error de conexión (${res.status}).`;
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return data as T;
}

export async function fetchDocumentBlobUrl(
  docId: number,
  download = false,
): Promise<{ url: string; contentType: string }> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'LegalHub');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(`/api/documents/${docId}/file${download ? '?download=1' : ''}`, {
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    throw new Error(errBody?.error || 'No se pudo abrir el documento.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  return { url, contentType: res.headers.get('content-type') || blob.type };
}

export async function fetchDocumentBuffer(
  docId: number,
): Promise<{ buffer: ArrayBuffer; contentType: string }> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'LegalHub');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(`/api/documents/${docId}/file`, {
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    throw new Error(errBody?.error || 'No se pudo cargar el documento.');
  }
  const buffer = await res.arrayBuffer();
  return {
    buffer,
    contentType: res.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function fetchCommunicationAudioBlobUrl(
  commId: number,
): Promise<{ url: string; contentType: string }> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'LegalHub');
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(`/api/communications/${commId}/audio`, {
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    throw new Error(errBody?.error || 'No se pudo reproducir la grabación.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  return { url, contentType: res.headers.get('content-type') || blob.type };
}
