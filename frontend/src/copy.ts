export const copy = {
  appName: "OfferSecure",
  strapline: "Verify every offer. Consent every pay.",
  skip: "Skip to main content",
  nav: {
    verify: "Inspect Offer",
    offers: "Offer Vault",
    passport: "Pay Passport",
    reports: "Report Fraud",
    account: "Identity & Check",
    issuer: "Issuer Console",
    verifier: "Sender Lookup",
    moderation: "Trust & Safety",
  },
  upload: {
    title: "Inspect an offer letter",
    subtitle:
      "Run deterministic integrity, compensation, and sender-risk checks on any offer document before you commit.",
    instruction:
      "Accepted formats: PDF, PNG, or JPEG (max 5 MB). OfferSecure inspects raw file signatures—never filenames or extensions.",
    choose: "Choose or drop offer document",
    checking: "Inspecting document…",
    submit: "Run risk assessment",
  },
  demo: "Local sandbox mode — OCR, DNS proof, and KMS key custody run through safe local adapters.",
  status:
    "Upload an offer on the left to inspect its deterministic risk score, trust tier, and signal breakdown.",
} as const;
