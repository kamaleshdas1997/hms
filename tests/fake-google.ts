/** A stand-in for Google: the token service and a Drive that keeps files in memory. */
/** Real Drive ids are never given twice. One counter for every fake, so that two tests never get the same file id. */
let issued = 0;

export class FakeGoogle {
  /** The account the owner signs in with. */
  email = "owner@example.com";
  files = new Map<string, { name: string; parent: string; bytes: Uint8Array }>();
  folders = new Set(["folder-1"]);
  refreshCalls = 0;
  calls: string[] = [];
  /** What the token service answers to a refresh: ok, or the error Google gives when the owner took the permission back. */
  refresh: "ok" | "revoked" | "down" = "ok";
  failNext: { status: number; reason?: string } | null = null;

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    this.calls.push(`${method} ${url.split("?")[0]}`);
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const form = new URLSearchParams(String(init?.body));
      if (form.get("grant_type") === "authorization_code") {
        if (form.get("code") === "no-refresh") return Response.json({ access_token: "a1", expires_in: 3600 });
        if (form.get("code") !== "good-code") return Response.json({ error: "invalid_grant" }, { status: 400 });
        return Response.json({ access_token: "a1", refresh_token: "r1-long-refresh-token-value", expires_in: 3600 });
      }
      this.refreshCalls++;
      if (this.refresh === "down") throw new TypeError("network");
      if (this.refresh === "revoked") return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: `a${this.refreshCalls + 1}`, expires_in: 3600 });
    }
    if (!(init?.headers as Record<string, string> | undefined)?.Authorization?.startsWith("Bearer a")) return new Response("no", { status: 401 });
    if (this.failNext) {
      const { status, reason } = this.failNext;
      this.failNext = null;
      return Response.json({ error: { errors: [{ reason }] } }, { status });
    }
    if (url.includes("/oauth2/v3/userinfo")) return Response.json({ email: this.email });
    if (method === "POST" && url.includes("/drive/v3/files") && !url.includes("/upload/")) {
      const made = `folder-${++issued}`;
      this.folders.add(made);
      return Response.json({ id: made });
    }
    if (url.includes("/upload/drive/v3/files")) {
      const body = Buffer.from(init!.body as Buffer);
      const text = body.toString("latin1");
      const meta = JSON.parse(text.split("\r\n\r\n")[1]!.split("\r\n")[0]!) as { name: string; parents: string[] };
      if (!this.folders.has(meta.parents[0]!)) return Response.json({ error: { errors: [{ reason: "notFound" }] } }, { status: 404 });
      const marker = "Content-Type: application/octet-stream\r\n\r\n";
      const start = body.indexOf(marker) + marker.length;
      const end = body.lastIndexOf("\r\n--");
      const id = `file-${++issued}`;
      this.files.set(id, { name: meta.name, parent: meta.parents[0]!, bytes: new Uint8Array(body.subarray(start, end)) });
      return Response.json({ id });
    }
    const id = decodeURIComponent(/\/files\/([^/?]+)/.exec(url)?.[1] ?? "");
    if (url.includes("/files/") && method === "DELETE") return this.files.delete(id) ? new Response(null, { status: 204 }) : new Response("gone", { status: 404 });
    if (url.includes("alt=media")) {
      const file = this.files.get(id);
      return file ? new Response(Buffer.from(file.bytes)) : new Response("gone", { status: 404 });
    }
    if (url.includes("/files/")) return this.folders.has(id) ? Response.json({ id, trashed: false }) : new Response("gone", { status: 404 });
    return new Response("?", { status: 400 });
  };
}
