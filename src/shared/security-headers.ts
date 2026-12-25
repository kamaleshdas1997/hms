/** The headers every response carries. Kept apart from next.config.ts so that a test can read them. */
export function securityHeaders(opts: { supabaseUrl?: string; dev?: boolean }): { key: string; value: string }[] {
  const supabase = opts.supabaseUrl ? new URL(opts.supabaseUrl).origin : "";
  const csp = [
    "default-src 'self'",
    // Next.js writes small inline scripts and styles into every page.
    `script-src 'self' 'unsafe-inline'${opts.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' blob: ${supabase}${opts.dev ? " ws:" : ""}`.trim(),
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  return [
    { key: "Content-Security-Policy", value: csp },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "same-origin" },
    // The camera is for ID photos. Nothing else on the device is asked for.
    { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
