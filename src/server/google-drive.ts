/**
 * Google Drive, reached over plain HTTPS with the owner's own sign-in (OAuth). The app asks only for `drive.file`: files the
 * app made itself, never the rest of the owner's Drive. Every function takes `fetch` so that tests never reach Google.
 */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

type Fetch = typeof fetch;

/** The owner must sign in with Google again: the permission was taken back, or the token no longer works. Nothing is lost. */
export class DriveDisconnectedError extends Error {
  constructor() {
    super("Google Drive is not connected any more. The owner must connect it again in Hotel details.");
  }
}

/** Google could not be reached or answered with a problem. Not a refusal: sync tries the change again later. */
export class DriveUnavailableError extends Error {
  constructor(detail = "") {
    super(`Google Drive did not answer.${detail ? ` (${detail})` : ""} The change is kept and tried again.`);
  }
}

export interface GoogleConfig { clientId: string; clientSecret: string; redirectUri: string }

/**
 * GOOGLE_REDIRECT_URI may list several addresses, separated by commas (one for local work, one for the live site). The one used is
 * the one on the address the person came by, so the same settings work in both places. Each must be added to the OAuth client in
 * Google Cloud exactly as written.
 */
export function redirectFor(config: GoogleConfig, host: string | null): GoogleConfig {
  const all = config.redirectUri.split(/[,\s]+/).filter(Boolean);
  const match = host ? all.find((uri) => { try { return new URL(uri).host === host; } catch { return false; } }) : undefined;
  return { ...config, redirectUri: match ?? all[0] ?? config.redirectUri };
}

/** Null while the app owner has not set Google up: the Drive option is then shown as not available. */
export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;
  return clientId && clientSecret && redirectUri ? { clientId, clientSecret, redirectUri } : null;
}
export function requireGoogleConfig(): GoogleConfig {
  const config = googleConfig();
  if (!config) throw new Error("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI must be set. See .env.example.");
  return config;
}

export function authorizeUrl(config: GoogleConfig, state: string): string {
  const query = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code", scope: DRIVE_SCOPE,
    // Offline access gives a refresh token; "consent" makes Google give it again when the owner connects a second time.
    access_type: "offline", prompt: "consent", include_granted_scopes: "false", state,
  });
  return `${AUTH}?${query}`;
}

interface TokenReply { access_token?: string; refresh_token?: string; expires_in?: number; error?: string }

async function tokenCall(send: Fetch, body: Record<string, string>): Promise<TokenReply> {
  let reply: Response;
  try {
    reply = await send(TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  } catch {
    throw new DriveUnavailableError();
  }
  const data = (await reply.json().catch(() => ({}))) as TokenReply;
  if (reply.ok && data.access_token) return data;
  // Google says "invalid_grant" when the owner took the permission back or the token expired: only they can fix it.
  if (data.error === "invalid_grant" || data.error === "invalid_client" || data.error === "unauthorized_client") throw new DriveDisconnectedError();
  throw new DriveUnavailableError(String(reply.status));
}

export async function exchangeCode(config: GoogleConfig, code: string, send: Fetch = fetch): Promise<{ refreshToken: string; accessToken: string; expiresIn: number }> {
  const data = await tokenCall(send, {
    code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri, grant_type: "authorization_code",
  });
  if (!data.refresh_token) throw new DriveDisconnectedError();
  return { refreshToken: data.refresh_token, accessToken: data.access_token!, expiresIn: data.expires_in ?? 3000 };
}

const cached = new Map<string, { token: string; until: number }>();

/** A short-lived access token for a refresh token. Kept in memory for most of its hour, never written anywhere. */
export async function accessToken(config: GoogleConfig, refreshToken: string, send: Fetch = fetch, now = Date.now()): Promise<string> {
  const key = refreshToken.slice(-24);
  const hit = cached.get(key);
  if (hit && hit.until > now) return hit.token;
  const data = await tokenCall(send, { refresh_token: refreshToken, client_id: config.clientId, client_secret: config.clientSecret, grant_type: "refresh_token" });
  cached.set(key, { token: data.access_token!, until: now + Math.max(60, (data.expires_in ?? 3000) - 120) * 1000 });
  return data.access_token!;
}
export const forgetAccessTokens = () => cached.clear();

async function call(send: Fetch, token: string, url: string, init: RequestInit = {}): Promise<Response> {
  let reply: Response;
  try {
    reply = await send(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } });
  } catch {
    throw new DriveUnavailableError();
  }
  if (reply.status === 401 || reply.status === 403) {
    // 403 is also "rate limit exceeded" and "storage full": those are not a lost permission.
    const problem = (await reply.clone().json().catch(() => null)) as { error?: { errors?: { reason?: string }[] } } | null;
    const reason = problem?.error?.errors?.[0]?.reason ?? "";
    if (reply.status === 401 || reason === "insufficientPermissions" || reason === "authError") throw new DriveDisconnectedError();
    throw new DriveUnavailableError(reason || "403");
  }
  return reply;
}

/** The Google account the token belongs to, shown to the owner so they know which Drive is linked. */
export async function accountEmail(token: string, send: Fetch = fetch): Promise<string> {
  const reply = await call(send, token, "https://www.googleapis.com/oauth2/v3/userinfo");
  const data = (await reply.json().catch(() => ({}))) as { email?: string };
  if (!reply.ok || !data.email) throw new DriveUnavailableError(String(reply.status));
  return data.email;
}

export async function createFolder(token: string, name: string, send: Fetch = fetch): Promise<string> {
  const reply = await call(send, token, `${API}/files?fields=id`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder" }),
  });
  const data = (await reply.json().catch(() => ({}))) as { id?: string };
  if (!reply.ok || !data.id) throw new DriveUnavailableError(String(reply.status));
  return data.id;
}

/** True while the folder is there and not in the bin. A folder the owner deleted or binned needs a new connection. */
export async function folderIsUsable(token: string, folderId: string, send: Fetch = fetch): Promise<boolean> {
  const reply = await call(send, token, `${API}/files/${encodeURIComponent(folderId)}?fields=id,trashed`);
  if (reply.status === 404) return false;
  const data = (await reply.json().catch(() => ({}))) as { trashed?: boolean };
  if (!reply.ok) throw new DriveUnavailableError(String(reply.status));
  return data.trashed !== true;
}

export async function uploadFile(token: string, folderId: string, name: string, bytes: Uint8Array, send: Fetch = fetch): Promise<string> {
  const boundary = `hms${Math.random().toString(36).slice(2)}`;
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folderId] })}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`;
  const body = Buffer.concat([Buffer.from(head), Buffer.from(bytes), Buffer.from(`\r\n--${boundary}--`)]);
  const reply = await call(send, token, `${UPLOAD}/files?uploadType=multipart&fields=id`, {
    method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
  });
  const data = (await reply.json().catch(() => ({}))) as { id?: string };
  if (reply.status === 404) throw new DriveDisconnectedError(); // the folder is gone
  if (!reply.ok || !data.id) throw new DriveUnavailableError(String(reply.status));
  return data.id;
}

export async function downloadFile(token: string, fileId: string, send: Fetch = fetch): Promise<Uint8Array> {
  const reply = await call(send, token, `${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  if (reply.status === 404) throw new Error("The photo could not be read.");
  if (!reply.ok) throw new DriveUnavailableError(String(reply.status));
  return new Uint8Array(await reply.arrayBuffer());
}

/** Permanent: the file does not go to the bin. A file that is already gone counts as erased. */
export async function deleteFile(token: string, fileId: string, send: Fetch = fetch): Promise<void> {
  const reply = await call(send, token, `${API}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
  if (reply.status === 404 || reply.status === 410 || reply.ok) return;
  throw new DriveUnavailableError(String(reply.status));
}
