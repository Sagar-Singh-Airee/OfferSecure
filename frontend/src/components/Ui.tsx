import { useState } from "react";
import type { Trust } from "../api";
import { copy } from "../copy";

export function Alert({
  message,
  variant = "info",
}: {
  message: string;
  variant?: "info" | "error" | "ok";
}): JSX.Element {
  const cls =
    variant === "error" ? "alert alert--error" : variant === "ok" ? "alert alert--ok" : "alert";
  return (
    <p className={cls} role={variant === "error" ? "alert" : "status"}>
      {message}
    </p>
  );
}

export function TrustBadge({ value }: { value: Trust | null }): JSX.Element {
  if (!value) {
    return <span className="badge badge--neutral">○ Pending review</span>;
  }
  const data: Record<Trust, [string, string]> = {
    GREEN: ["✓", "Verified"],
    YELLOW: ["!", "Needs review"],
    RED: ["×", "High risk"],
  };
  const [icon, label] = data[value];
  return (
    <span className={`badge badge--${value.toLowerCase()}`}>
      <span aria-hidden="true">{icon}</span> {label}
    </span>
  );
}

export function RiskMeter({ score, trust }: { score: number; trust: Trust }): JSX.Element {
  const clamped = Math.max(0, Math.min(100, score));
  return (
    <div className="meter" aria-label={`Risk score ${clamped} out of 100`}>
      <div
        className={`meter__fill meter__fill--${trust.toLowerCase()}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }): JSX.Element {
  const [copied, setCopied] = useState(false);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button className="secondary" type="button" onClick={handleCopy}>
      {copied ? "Copied to clipboard" : label}
    </button>
  );
}

export function Page({
  title,
  subtitle,
  eyebrow = copy.appName,
  children,
}: {
  title: string;
  subtitle: string;
  eyebrow?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <main className="workspace-main" id="main-content" tabIndex={-1}>
      <header className="page-header">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </header>
      {children}
    </main>
  );
}
