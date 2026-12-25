// The service worker. It is served by a route, not from /public, so that it can carry
// the build id: a new build changes this file, which makes browsers install it.
//
// What it keeps on the device: the app's script and style files and the icons, which
// are the same for everyone, and the "You are offline" page. It never keeps pages,
// data or anything for a logged-in person. The one page it keeps besides "offline" is the
// front desk (/desk), which is the same for everyone: its data is in the device's own
// database (src/local), never in a cache here.
const SOURCE = `
const VERSION = "__VERSION__";
const FILES = "hms-files-" + VERSION;
const SHELL = "hms-shell-" + VERSION;
const OFFLINE = "/offline";
const DESK = "/desk";

// Keeps a page and the script and style files it needs, so that it opens offline.
async function keepPage(path, reply) {
  const html = await reply.clone().text();
  await (await caches.open(SHELL)).put(path, reply);
  const files = await caches.open(FILES);
  const wanted = new Set(
    [...html.matchAll(/\\/_next\\/static\\/[^"'\\s)\\\\<>]+/g)].map((match) => match[0]),
  );
  await Promise.all([...wanted].map(async (url) => {
    if (await files.match(url)) return;
    const file = await fetch(url);
    if (file.ok) await files.put(url, file);
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const reply = await fetch(OFFLINE, { cache: "reload" });
    if (!reply.ok) throw new Error("The offline page is not available.");
    const html = await reply.clone().text();
    await (await caches.open(SHELL)).put(OFFLINE, reply);
    // The files the offline page needs, so that it looks right without the internet.
    const wanted = new Set(
      [...html.matchAll(/\\/_next\\/static\\/[^"'\\s)\\\\<>]+/g)].map((match) => match[0]),
    );
    wanted.add("/icons/icon-192.png");
    // The fonts a bill PDF is drawn with, so that a bill can be printed offline.
    wanted.add("/fonts/DejaVuSans-subset.ttf");
    wanted.add("/fonts/DejaVuSans-Bold-subset.ttf");
    const files = await caches.open(FILES);
    await Promise.all([...wanted].map(async (url) => {
      const file = await fetch(url);
      if (file.ok) await files.put(url, file);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== FILES && name !== SHELL) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/fonts/")) {
    // These file names change when their content changes, so a saved copy is always right.
    event.respondWith((async () => {
      const files = await caches.open(FILES);
      const saved = await files.match(request);
      if (saved) return saved;
      const fresh = await fetch(request);
      if (fresh.ok) await files.put(request, fresh.clone());
      return fresh;
    })());
    return;
  }

  if (url.pathname === DESK) {
    // Newest copy when online. A redirect means nobody is logged in: keep nothing.
    event.respondWith(fetch(request).then(async (reply) => {
      if (reply.ok && !reply.redirected) event.waitUntil(keepPage(DESK, reply.clone()).catch(() => {}));
      return reply;
    }).catch(async () => (await (await caches.open(SHELL)).match(DESK)) ?? (await (await caches.open(SHELL)).match(OFFLINE)) ?? Response.error()));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => {
      const shell = await caches.open(SHELL);
      // The app's start page opens the front desk, which works from the device's data.
      const page = (url.pathname === "/" ? await shell.match(DESK) : null) ?? (await shell.match(OFFLINE));
      return page ?? Response.error();
    }));
  }
});
`;

export const dynamic = "force-static";

export function GET() {
  return new Response(SOURCE.replace("__VERSION__", process.env.BUILD_ID ?? "dev"), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "Service-Worker-Allowed": "/",
    },
  });
}
