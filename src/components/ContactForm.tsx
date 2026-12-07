"use client";

import { useSearchParams } from "next/navigation";
import { useState, useEffect, useRef, type FormEvent } from "react";
import { ArrowRight, ChevronDown, Spinner } from "@/components/icons";
import { site } from "@/content/site";
import {
  isProjectType,
  projectTypes,
  stages,
  timings,
  type ContactErrors,
  type ProjectType,
} from "@/lib/contact";

type Status =
  | { state: "idle" | "sending" }
  | { state: "sent"; email: string }
  | { state: "error" };

declare global {
  interface Window {
    turnstile?: {
      render: (container: string | HTMLElement, options: Record<string, unknown>) => string;
      remove: (widgetId: string) => void;
      reset: (widgetId: string) => void;
    };
  }
}

const field =
  "w-full rounded-xl border border-btn2-line bg-field px-4 text-base text-text placeholder:text-[#7D8594] aria-[invalid=true]:border-[#F2879F] focus-visible:outline-offset-2";

/** Reads ?type= (and the no-JS ?status=) from the URL, then renders the form. */
export function ContactFormWithParams() {
  const params = useSearchParams();
  const type = params.get("type");
  const status = params.get("status");
  return (
    <ContactForm
      initialType={isProjectType(type) ? type : "build"}
      initialStatus={
        status === "sent"
          ? { state: "sent", email: params.get("email") ?? "" }
          : status === "error"
            ? { state: "error" }
            : { state: "idle" }
      }
    />
  );
}

export function ContactForm({
  initialType = "build",
  initialStatus = { state: "idle" },
}: {
  initialType?: ProjectType;
  initialStatus?: Status;
}) {
  const [type, setType] = useState<ProjectType>(initialType);
  const [status, setStatus] = useState<Status>(initialStatus);
  const [errors, setErrors] = useState<ContactErrors>({});

  // Controlled form state for state preservation on error
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [stage, setStage] = useState<string>(stages[0]);
  const [timing, setTiming] = useState<string>(timings[0]);
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [companyFax, setCompanyFax] = useState(""); // Honeypot

  // Layer 2: Time-to-Submit (Dwell Time) tracking
  const [formLoadedAt] = useState(() => Date.now());

  // Layer 3: Cloudflare Turnstile
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!turnstileSiteKey) return;
    const scriptId = "cf-turnstile-script";

    const renderWidget = () => {
      if (window.turnstile && document.getElementById("turnstile-widget")) {
        try {
          if (widgetIdRef.current !== null) {
            window.turnstile.remove(widgetIdRef.current);
          }
          widgetIdRef.current = window.turnstile.render("#turnstile-widget", {
            sitekey: turnstileSiteKey,
            callback: (token: unknown) => {
              if (typeof token === "string") {
                setTurnstileToken(token);
                if (errors.turnstile) {
                  setErrors((prev) => ({ ...prev, turnstile: undefined }));
                }
              }
            },
            "expired-callback": () => {
              setTurnstileToken("");
            },
            "error-callback": () => {
              setTurnstileToken("");
            },
          });
        } catch (e) {
          console.error("Turnstile render error:", e);
        }
      }
    };

    if (!document.getElementById(scriptId)) {
      const script = document.createElement("script");
      script.id = scriptId;
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.onload = renderWidget;
      document.body.appendChild(script);
    } else {
      renderWidget();
    }

    return () => {
      if (widgetIdRef.current !== null && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {}
      }
    };
  }, [turnstileSiteKey, errors.turnstile]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (turnstileSiteKey && !turnstileToken) {
      setErrors((prev) => ({
        ...prev,
        turnstile: "Please complete the human verification check.",
      }));
      return;
    }

    setStatus({ state: "sending" });
    setErrors({});

    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          name,
          email,
          stage,
          timing,
          message,
          website,
          company_fax: companyFax,
          formLoadedAt,
          turnstileToken,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setStatus({ state: "sent", email });
        return;
      }
      if (res.status === 400 && body.fields) {
        setErrors(body.fields);
        setStatus({ state: "idle" });
        return;
      }
      if (res.status === 403) {
        setErrors((prev) => ({
          ...prev,
          turnstile: typeof body.message === "string" ? body.message : "Verification failed. Please retry.",
        }));
        setStatus({ state: "idle" });
        return;
      }
      setStatus({ state: "error" });
    } catch {
      setStatus({ state: "error" });
    }
  }

  const clearError = (name: keyof ContactErrors) => {
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
    if (status.state === "error") setStatus({ state: "idle" });
  };

  const describe = (name: keyof ContactErrors) => (errors[name] ? `${name}-error` : undefined);
  const errorText = (name: keyof ContactErrors) =>
    errors[name] ? (
      <span id={`${name}-error`} className="text-sm text-[#F2879F]">
        {errors[name]}
      </span>
    ) : null;

  const box =
    "flex min-w-0 flex-[1_1_480px] flex-col gap-[26px] rounded-[28px] border border-line bg-surface p-6 md:rounded-[32px] md:p-10";

  if (status.state === "sent") {
    return (
      <div className={box} role="status">
        <h2 className="text-[28px] leading-[1.15] font-extrabold tracking-[-0.02em]">
          Message sent.
        </h2>
        <p className="text-lg leading-[1.6] text-body">
          I&apos;ll reply to {email ? <strong className="text-text">{email}</strong> : "you"} within
          a day. If it&apos;s urgent,{" "}
          <a
            href={`https://wa.me/${site.whatsapp}`}
            className="font-semibold text-accent underline underline-offset-2"
          >
            WhatsApp
          </a>{" "}
          is the fastest way to reach me.
        </p>
      </div>
    );
  }

  return (
    <form
      method="post"
      action="/api/contact"
      onSubmit={onSubmit}
      noValidate
      className={box}
      aria-label="Contact form"
      aria-busy={status.state === "sending"}
      {...({
        toolname: "submit_project_inquiry",
        tooldescription: "Submit a mobile app development project inquiry to Shahzaib Hassan",
      })}
    >
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-[15px] font-bold">What do you need?</legend>
        <div className="flex flex-wrap gap-2">
          {projectTypes.map((t) => {
            const pressed = type === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => setType(t.id)}
                className={`min-h-11 rounded-full border px-[18px] py-3 text-[15px] transition-colors ${
                  pressed
                    ? "border-accent bg-accent font-bold text-on-accent"
                    : "border-btn2-line font-medium hover:border-text"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <input type="hidden" name="type" value={type} />
      </fieldset>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="c-name" className="text-[15px] font-semibold">
            Your name
          </label>
          <input
            id="c-name"
            name="name"
            type="text"
            autoComplete="name"
            required
            maxLength={120}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              clearError("name");
            }}
            placeholder="Alex Johnson"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={describe("name")}
            className={`${field} h-[52px]`}
            {...({ toolparamdescription: "Sender full name" })}
          />
          {errorText("name")}
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="c-email" className="text-[15px] font-semibold">
            Email
          </label>
          <input
            id="c-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={200}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              clearError("email");
            }}
            placeholder="alex@company.com"
            aria-invalid={Boolean(errors.email)}
            aria-describedby={describe("email")}
            className={`${field} h-[52px]`}
            {...({ toolparamdescription: "Sender contact email address" })}
          />
          {errorText("email")}
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-4">
        <Select
          id="c-stage"
          name="stage"
          label="Where is the app now?"
          options={stages}
          value={stage}
          onChange={(v) => {
            setStage(v);
            clearError("stage");
          }}
        />
        <Select
          id="c-time"
          name="timing"
          label="When do you want to start?"
          options={timings}
          value={timing}
          onChange={(v) => {
            setTiming(v);
            clearError("timing");
          }}
        />
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="c-msg" className="text-[15px] font-semibold">
          Tell me about the project
        </label>
        <textarea
          id="c-msg"
          name="message"
          rows={6}
          required
          maxLength={5000}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            clearError("message");
          }}
          placeholder="What the app does, what's working, and what's in the way."
          aria-invalid={Boolean(errors.message)}
          aria-describedby={describe("message")}
          className={`${field} resize-y py-3.5 leading-normal`}
          {...({ toolparamdescription: "Detailed description of the mobile app project or inquiry" })}
        />
        {errorText("message")}
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="c-website" className="text-[15px] font-semibold">
          Website <span className="font-normal text-muted">(Optional)</span>
        </label>
        <input
          id="c-website"
          name="website"
          type="text"
          autoComplete="url"
          maxLength={300}
          value={website}
          onChange={(e) => {
            setWebsite(e.target.value);
            clearError("website");
          }}
          placeholder="https://example.com"
          aria-invalid={Boolean(errors.website)}
          aria-describedby={describe("website")}
          className={`${field} h-[52px]`}
        />
        {errorText("website")}
      </div>

      {/* Layer 1: Honeypot Field (Invisible bot trap) */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          left: "-9999px",
          opacity: 0,
          height: 0,
          width: 0,
          overflow: "hidden",
        }}
      >
        <label htmlFor="c-fax">Company Fax</label>
        <input
          id="c-fax"
          name="company_fax"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={companyFax}
          onChange={(e) => setCompanyFax(e.target.value)}
        />
      </div>

      {/* Layer 3: Cloudflare Turnstile Widget */}
      {turnstileSiteKey && (
        <div className="flex flex-col gap-2">
          <div id="turnstile-widget" />
          {errorText("turnstile")}
        </div>
      )}

      {status.state === "error" && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F2879F]/40 bg-[#F2879F]/10 px-4 py-3 text-base leading-normal"
        >
          <p className="flex-1">
            Your message didn&apos;t send. Email me directly at{" "}
            <a href={`mailto:${site.email}`} className="font-semibold text-accent underline underline-offset-2">
              {site.email}
            </a>{" "}
            or try submitting again.
          </p>
          <button
            type="button"
            onClick={() => setStatus({ state: "idle" })}
            className="rounded-lg border border-[#F2879F]/50 px-3 py-1 text-sm font-semibold text-text transition-colors hover:bg-[#F2879F]/20"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <span className="text-sm text-muted">Your details are only used to reply to you.</span>
        <button
          type="submit"
          data-magnetic
          disabled={status.state === "sending"}
          className="flex min-h-11 items-center gap-2.5 rounded-[14px] bg-accent px-[26px] py-4 text-[17px] font-bold text-on-accent transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-70"
        >
          {status.state === "sending" ? (
            <>
              <Spinner size={18} className="text-on-accent" />
              <span>Sending…</span>
            </>
          ) : (
            <>
              <span>Send message</span>
              <ArrowRight size={18} strokeWidth={2.2} />
            </>
          )}
        </button>
      </div>
    </form>
  );
}

function Select({
  id,
  name,
  label,
  options,
  value,
  onChange,
}: {
  id: string;
  name: string;
  label: string;
  options: readonly string[];
  value: string;
  onChange: (val: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[15px] font-semibold">
        {label}
      </label>
      <span className="relative block">
        <select
          id={id}
          name={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${field} h-[52px] cursor-pointer appearance-none pr-12`}
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <ChevronDown
          size={18}
          className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-muted"
        />
      </span>
    </div>
  );
}
