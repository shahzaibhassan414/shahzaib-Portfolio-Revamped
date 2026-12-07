// Contact form fields and validation, shared by the form and POST /api/contact.
// Option wording is from docs/copy-and-seo.md section 11.

export const projectTypes = [
  { id: "build", label: "Build a new app" },
  { id: "rescue", label: "Rescue an existing app" },
  { id: "maintain", label: "Ongoing maintenance" },
  { id: "other", label: "Something else" },
] as const;

export const stages = ["Just an idea", "Designs ready", "In development", "Live on the stores"] as const;
export const timings = ["As soon as possible", "Within a month", "In 1 to 3 months", "Just exploring"] as const;

export type ProjectType = (typeof projectTypes)[number]["id"];

export type ContactInput = {
  type: ProjectType;
  name: string;
  email: string;
  stage: (typeof stages)[number];
  timing: (typeof timings)[number];
  message: string;
  website?: string;
  formLoadedAt?: number;
  turnstileToken?: string;
  company_fax?: string;
};

export type ContactErrors = Partial<Record<keyof ContactInput | "turnstile", string>>;

export function isProjectType(value: unknown): value is ProjectType {
  return projectTypes.some((t) => t.id === value);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "tempmail.com",
  "guerrillamail.com",
  "10minutemail.com",
  "yopmail.com",
  "dispostable.com",
  "sharklasers.com",
  "getairmail.com",
  "trashmail.com",
  "throwawaymail.com",
  "temp-mail.org",
  "fakeinbox.com",
  "maildrop.cc",
  "mohmal.com",
  "getnada.com",
  "burnermail.io",
  "nada.ltd",
  "10minutemail.net",
  "generator.email",
]);

const SPAM_PHRASES = [
  "buy backlinks",
  "seo services",
  "guest post",
  "crypto recovery",
  "casino",
  "telegram @",
  "whatsapp @",
  "forex trading",
  "binary options",
  "cheap traffic",
  "escrow service",
  "seo audit",
  "rank #1",
  "guaranteed ranking",
  "crypto trading",
];

const URL_REGEX = /https?:\/\/|www\./i;
const GIBBERISH_REGEX = /([bcdfghjklmnpqrstvwxyz]{6,})|([aeiou]{6,})/i;

/** Validates raw input. Returns the cleaned values or a map of field errors. */
export function validateContact(raw: Record<string, unknown>):
  | { ok: true; data: ContactInput }
  | { ok: false; errors: ContactErrors } {
  const str = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string).trim() : "");
  const errors: ContactErrors = {};

  const type = str("type");
  const name = str("name");
  const email = str("email");
  const stage = str("stage");
  const timing = str("timing");
  const message = str("message");
  let website = str("website");

  if (!isProjectType(type)) errors.type = "Choose what you need.";

  if (!name) {
    errors.name = "Enter your name.";
  } else if (name.length < 2 || name.length > 80) {
    errors.name = "Name must be between 2 and 80 characters.";
  } else if (URL_REGEX.test(name)) {
    errors.name = "Names cannot contain URLs.";
  } else if (GIBBERISH_REGEX.test(name)) {
    errors.name = "Please enter a valid name.";
  }

  if (!EMAIL.test(email) || email.length > 200) {
    errors.email = "Enter a valid email address.";
  } else {
    const domain = email.split("@")[1]?.toLowerCase();
    if (domain && DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
      errors.email = "Please use a valid non-disposable email address.";
    }
  }

  if (!stages.includes(stage as ContactInput["stage"])) errors.stage = "Choose where the app is now.";
  if (!timings.includes(timing as ContactInput["timing"])) errors.timing = "Choose when you want to start.";

  if (!message) {
    errors.message = "Tell me a little about the project.";
  } else if (message.length < 25) {
    errors.message = "Please provide at least 25 characters describing your project.";
  } else if (message.length > 5000) {
    errors.message = "Keep the message under 5,000 characters.";
  } else {
    const urlMatches = message.match(/https?:\/\/|www\./gi) || [];
    if (urlMatches.length > 2) {
      errors.message = "Too many links in message.";
    }
    const lowerMsg = message.toLowerCase();
    for (const phrase of SPAM_PHRASES) {
      if (lowerMsg.includes(phrase)) {
        errors.message = "Your message contains disallowed phrases.";
        break;
      }
    }
  }

  if (website) {
    if (!/^https?:\/\//i.test(website)) {
      website = "https://" + website;
    }
    try {
      new URL(website);
    } catch {
      errors.website = "Enter a valid URL.";
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: {
      type: type as ProjectType,
      name,
      email,
      stage: stage as ContactInput["stage"],
      timing: timing as ContactInput["timing"],
      message,
      ...(website ? { website } : {}),
    },
  };
}
