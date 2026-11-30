import {
  Component,
  type ErrorInfo,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { SignalLevel, Trust } from "../api";
import { copy } from "../copy";

/**
 * Synchronizes the browser document title on route changes for screen-reader and tab clarity.
 */
export function useDocumentTitle(title: string, exact = false): void {
  useEffect(() => {
    document.title = exact ? title : `${title} — ${copy.appName}`;
  }, [title, exact]);
}

/**
 * React error boundary displaying a clean recovery screen if a workspace view crashes.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): { hasError: boolean; message: string } {
    return { hasError: true, message: error.message || "Unexpected application error." };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("OfferSecure render boundary caught error:", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main className="error-boundary" role="alert">
          <p className="eyebrow">Recovery</p>
          <h1>Something went wrong</h1>
          <p className="muted">{this.state.message}</p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, message: "" });
              window.location.assign("/");
            }}
          >
            Return to workspace
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}

/**
 * Renders accessible placeholder shimmer cards while asynchronous workspace queries load.
 */
export function LoadingSkeleton({ count = 3, label = "Loading…" }: { count?: number; label?: string }): JSX.Element {
  return (
    <div className="skeleton-stack" role="status" aria-label={label}>
      {Array.from({ length: count }, (_, idx) => (
        <div className="skeleton-card" key={idx} aria-hidden="true" />
      ))}
    </div>
  );
}

/**
 * Announces status updates or validation failures using semantic live-region roles (`status` / `alert`).
 */
const ALERT_VARIANT_META: Record<"info" | "error" | "ok", { cls: string; prefix: string }> = {
  info: { cls: "alert", prefix: "Note:" },
  error: { cls: "alert alert--error", prefix: "Action needed:" },
  ok: { cls: "alert alert--ok", prefix: "Confirmed:" },
};

export function Alert({
  message,
  variant = "info",
}: {
  message: string;
  variant?: "info" | "error" | "ok";
}): JSX.Element {
  const { cls, prefix } = ALERT_VARIANT_META[variant];
  return (
    <p className={cls} role={variant === "error" ? "alert" : "status"}>
      <span className="alert__prefix">{prefix}</span> {message}
    </p>
  );
}

export type BadgeTone = "green" | "yellow" | "red" | "neutral";

/**
 * Reusable status badge with consistent contrast-checked semantic tones.
 */
export function StatusBadge({
  tone = "neutral",
  label,
  icon,
}: {
  tone?: BadgeTone;
  label: string;
  icon?: string;
}): JSX.Element {
  return (
    <span className={`badge badge--${tone}`}>
      {icon && <span aria-hidden="true">{icon}</span>}
      {icon ? ` ${label}` : label}
    </span>
  );
}

/**
 * Renders an accessible trust classification badge pairing explicit status icons with text labels.
 */
export function TrustBadge({ value }: { value: Trust | null }): JSX.Element {
  if (!value) {
    return <StatusBadge tone="neutral" icon="○" label="Pending review" />;
  }
  const data: Record<Trust, { tone: BadgeTone; icon: string; label: string }> = {
    GREEN: { tone: "green", icon: "✓", label: "Verified" },
    YELLOW: { tone: "yellow", icon: "!", label: "Needs review" },
    RED: { tone: "red", icon: "×", label: "High risk" },
  };
  const meta = data[value];
  return <StatusBadge tone={meta.tone} icon={meta.icon} label={meta.label} />;
}

/**
 * Maps deterministic fraud/integrity signal severity levels to consistent badge metadata.
 */
export function signalStatusMeta(level: SignalLevel): { cls: string; text: string } {
  switch (level) {
    case "HARD_RED_FLAG":
      return { cls: "badge badge--red", text: "Critical flag" };
    case "RISK":
      return { cls: "badge badge--yellow", text: "Risk signal" };
    case "POSITIVE":
      return { cls: "badge badge--green", text: "Verified" };
    default:
      return { cls: "badge badge--neutral", text: "Clear" };
  }
}

/**
 * Accessible progressbar visualization for an offer's deterministic risk score (0–100).
 */
export function RiskMeter({ score, trust }: { score: number; trust: Trust }): JSX.Element {
  const clamped = Math.max(0, Math.min(100, score));
  const valueText = `${clamped} out of 100 risk score (${trust.toLowerCase()})`;
  return (
    <div
      className="meter"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={valueText}
      aria-label={`Risk score ${clamped} out of 100`}
    >
      <div
        className={`meter__fill meter__fill--${trust.toLowerCase()}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

/**
 * Copies a token, ID, or URL to the clipboard with transient confirmation and unmount timer cleanup.
 */
export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API can reject when browser permission is denied or inside restricted frames
      setCopied(false);
    }
  }

  return (
    <button className="secondary" type="button" onClick={handleCopy}>
      {copied ? "Copied" : label}
    </button>
  );
}

/**
 * Standardized empty-state presentation supporting optional illustration and primary CTA.
 */
export function EmptyState({
  message,
  illustration,
  action,
}: {
  message: string;
  illustration?: ReactNode;
  action?: ReactNode;
}): JSX.Element {
  return (
    <div className="empty-state">
      {illustration}
      <p className="muted">{message}</p>
      {action}
    </div>
  );
}

export interface KeyValueRow {
  id?: string;
  label: string;
  value: ReactNode;
  mono?: boolean;
}

/**
 * Semantic definition list (`dl`) rendering structured label/value pairs cleanly across cards.
 */
export function KeyValueList({ items }: { items: readonly KeyValueRow[] }): JSX.Element {
  return (
    <dl className="kv-list">
      {items.map((item) => (
        <div className="kv-item" key={item.id ?? item.label}>
          <dt>{item.label}</dt>
          <dd className={item.mono ? "mono" : undefined}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Three-column summary metrics grid used across vault and governance dashboards.
 */
export function StatGrid({
  items,
}: {
  items: ReadonlyArray<{ label: string; value: ReactNode }>;
}): JSX.Element {
  return (
    <div className="stats-row">
      {items.map((item) => (
        <div className="stat-card" key={item.label}>
          <span className="stat-label">{item.label}</span>
          <strong className="stat-value">{item.value}</strong>
        </div>
      ))}
    </div>
  );
}

/**
 * Accessible pagination footer for filtered tables and document lists.
 */
export function PaginationBar({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  ariaLabel = "Pagination",
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
  ariaLabel?: string;
}): JSX.Element | null {
  if (totalItems <= pageSize) {
    return null;
  }
  const start = page * pageSize + 1;
  const end = Math.min((page + 1) * pageSize, totalItems);
  return (
    <nav className="pagination-bar" aria-label={ariaLabel}>
      <span className="muted mono">
        Showing {start}–{end} of {totalItems}
      </span>
      <div className="row-actions">
        <button
          type="button"
          className="secondary"
          disabled={page === 0}
          onClick={() => onPageChange(Math.max(0, page - 1))}
        >
          Previous
        </button>
        <button
          type="button"
          className="secondary"
          disabled={page >= totalPages - 1}
          onClick={() => onPageChange(Math.min(totalPages - 1, page + 1))}
        >
          Next
        </button>
      </div>
    </nav>
  );
}

function collectFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

function handleModalTabTrap(event: KeyboardEvent, container: HTMLElement | null): void {
  const focusables = collectFocusableElements(container);
  if (focusables.length === 0) {
    event.preventDefault();
    container?.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || !container?.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !container?.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Accessible confirmation modal dialog with Escape dismissal, Tab focus trapping
 * (including while busy with disabled buttons), and focus restoration.
 */
export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): JSX.Element | null {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
      previousFocusRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (busy || !cancelBtnRef.current) {
      dialogRef.current?.focus();
    } else if (!dialogRef.current?.contains(document.activeElement)) {
      cancelBtnRef.current.focus();
    }
  }, [open, busy]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !busy) {
        onCancel();
      } else if (event.key === "Tab") {
        handleModalTabTrap(event, dialogRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) {
    return null;
  }

  return (
    <div className="modal-backdrop">
      <button
        type="button"
        className="modal-scrim"
        aria-label="Dismiss confirmation dialog"
        tabIndex={-1}
        disabled={busy}
        onClick={onCancel}
      />
      <div
        ref={dialogRef}
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-busy={busy || undefined}
        tabIndex={-1}
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <h2 id={titleId}>{title}</h2>
        <p id={descId} className="muted">
          {description}
        </p>
        <div className="row-actions">
          <button
            ref={cancelBtnRef}
            className="secondary"
            type="button"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button type="button" disabled={busy} onClick={onConfirm}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Standard authenticated workspace page frame providing skip-link target `#main-content` and document title sync.
 */
export function Page({
  title,
  subtitle,
  eyebrow = copy.appName,
  documentTitle,
  children,
}: {
  title: string;
  subtitle: string;
  eyebrow?: string;
  documentTitle?: string;
  children: React.ReactNode;
}): JSX.Element {
  useDocumentTitle(documentTitle ?? title);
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
