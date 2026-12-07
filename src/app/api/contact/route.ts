import { projectTypes, validateContact } from "@/lib/contact";

// POST /api/contact
// Accepts JSON (from the form's fetch) or form-encoded data (no-JS fallback).
// Sends the enquiry with Resend's HTTP API when RESEND_API_KEY and CONTACT_TO_EMAIL are set.

const HONEYPOT = "company_fax";

// In-memory rate limiter: IP -> timestamps
const ipRateLimits = new Map<string, { timestamps: number[] }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  let record = ipRateLimits.get(ip);
  if (!record) {
    record = { timestamps: [] };
    ipRateLimits.set(ip, record);
  }
  // Remove entries older than 24 hours (86,400,000 ms)
  record.timestamps = record.timestamps.filter((t) => now - t < 86400000);

  // Layer 5: Max 3 submissions per IP per 15 minutes (900,000 ms)
  const recent15Min = record.timestamps.filter((t) => now - t < 900000).length;
  if (recent15Min >= 3) return false;

  // Layer 5: Max 10 submissions per IP per day
  if (record.timestamps.length >= 10) return false;

  record.timestamps.push(now);
  return true;
}

function wantsRedirect(request: Request) {
  return !request.headers.get("content-type")?.includes("application/json");
}

function respond(request: Request, status: number, body: Record<string, unknown>) {
  if (wantsRedirect(request)) {
    const url = new URL("/contact", request.url);
    url.searchParams.set("status", status === 200 ? "sent" : "error");
    if (status === 200 && typeof body.email === "string") url.searchParams.set("email", body.email);
    return Response.redirect(url, 303);
  }
  return Response.json(body, { status });
}

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "127.0.0.1";

  // Layer 5: IP Rate Limiting Check
  if (!checkRateLimit(ip)) {
    return respond(request, 429, {
      error: "rate_limit_exceeded",
      message: "Too many submissions. Please try again later.",
    });
  }

  let raw: Record<string, unknown>;
  try {
    raw = wantsRedirect(request)
      ? Object.fromEntries(await request.formData())
      : await request.json();
  } catch {
    return respond(request, 400, { error: "invalid_body" });
  }

  // Layer 1: Honeypot Field (Silently return 200 OK fake success if filled)
  if (typeof raw[HONEYPOT] === "string" && raw[HONEYPOT].trim() !== "") {
    return respond(request, 200, { ok: true });
  }

  // Layer 2: Time-to-Submit Check (Dwell Time Validation < 3500ms)
  const formLoadedAt = Number(raw.formLoadedAt) || 0;
  if (formLoadedAt > 0) {
    const elapsedTime = Date.now() - formLoadedAt;
    if (elapsedTime < 3500) {
      return respond(request, 200, { ok: true });
    }
  }

  // Layer 3: Cloudflare Turnstile Verification
  const turnstileSecret = process.env.TURNSTILE_SECRET_KEY;
  const turnstileToken =
    typeof raw.turnstileToken === "string"
      ? raw.turnstileToken
      : typeof raw["cf-turnstile-response"] === "string"
        ? raw["cf-turnstile-response"]
        : "";

  if (turnstileSecret) {
    if (!turnstileToken) {
      return respond(request, 403, {
        error: "turnstile_required",
        message: "Human verification required. Please complete the security check.",
      });
    }
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const cfRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          secret: turnstileSecret,
          response: turnstileToken,
          remoteip: ip,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const cfData = await cfRes.json();
      if (!cfData.success) {
        return respond(request, 403, {
          error: "turnstile_failed",
          message: "Human verification failed. Please try again.",
        });
      }
    } catch (err) {
      // Fail-open on Cloudflare API error/timeout so third-party outages never block real clients
      console.error("Turnstile verification error (fail-open):", err);
    }
  }

  // Layer 4: Strict Server-Side Validation & Content Filtering
  const result = validateContact(raw);
  if (!result.ok) {
    return respond(request, 400, { error: "invalid", fields: result.errors });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.CONTACT_TO_EMAIL;
  if (!apiKey || !to) {
    return respond(request, 503, { error: "not_configured" });
  }

  const { type, name, email, stage, timing, message, website } = result.data;
  const typeLabel = projectTypes.find((t) => t.id === type)?.label ?? type;

  // Layer 5: High-Intent Lead Tagging Subject Line
  const isHighPriority =
    (type === "rescue" || type === "build") &&
    (timing === "As soon as possible" || timing === "Within a month");
  const subjectPrefix = isHighPriority ? "[HIGH PRIORITY LEAD]" : "[NEW INQUIRY]";
  const subject = `${subjectPrefix} ${typeLabel}, from ${name}`;

  const text = [
    `What they need: ${typeLabel}`,
    `Name: ${name}`,
    `Email: ${email}`,
    `Where the app is now: ${stage}`,
    `When they want to start: ${timing}`,
    website ? `Website: ${website}` : "",
    "",
    message,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.CONTACT_FROM_EMAIL || "Portfolio contact form <onboarding@resend.dev>",
        to: [to],
        reply_to: email,
        subject,
        text,
      }),
    });
    if (!res.ok) {
      console.error("Resend error", res.status, await res.text());
      return respond(request, 502, { error: "send_failed" });
    }
  } catch (error) {
    console.error("Resend request failed", error);
    return respond(request, 502, { error: "send_failed" });
  }

  return respond(request, 200, { ok: true, email });
}
