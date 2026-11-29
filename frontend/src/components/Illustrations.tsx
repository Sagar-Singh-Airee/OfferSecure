export function VaultHeroIllustration(): JSX.Element {
  return (
    <svg
      viewBox="0 0 640 240"
      role="img"
      aria-label="Architectural cryptographic verification seal"
      style={{ display: "block", width: "100%", height: "auto", background: "#f1efe9" }}
    >
      <defs>
        <linearGradient id="tealSlab" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0f4c5c" />
          <stop offset="100%" stopColor="#093541" />
        </linearGradient>
        <linearGradient id="amberPrism" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#d97706" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
        <linearGradient id="glassPane" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
          <stop offset="100%" stopColor="#e2dfd7" stopOpacity="0.55" />
        </linearGradient>
      </defs>

      <g stroke="#e2dfd7" strokeWidth="1">
        <line x1="80" y1="0" x2="80" y2="240" />
        <line x1="240" y1="0" x2="240" y2="240" />
        <line x1="400" y1="0" x2="400" y2="240" />
        <line x1="560" y1="0" x2="560" y2="240" />
        <line x1="0" y1="60" x2="640" y2="60" />
        <line x1="0" y1="120" x2="640" y2="120" />
        <line x1="0" y1="180" x2="640" y2="180" />
      </g>

      <rect x="72" y="44" width="220" height="152" rx="14" fill="url(#tealSlab)" />
      <rect x="96" y="70" width="96" height="10" rx="5" fill="#e6f2f5" fillOpacity="0.85" />
      <rect x="96" y="92" width="144" height="7" rx="3.5" fill="#e6f2f5" fillOpacity="0.4" />
      <rect x="96" y="108" width="118" height="7" rx="3.5" fill="#e6f2f5" fillOpacity="0.4" />
      <rect x="96" y="144" width="76" height="24" rx="12" fill="#166534" />
      <path
        d="M116 156 l5 5 l11 -11"
        fill="none"
        stroke="#dcfce7"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      <rect
        x="236"
        y="32"
        width="186"
        height="176"
        rx="16"
        fill="url(#glassPane)"
        stroke="#cbd5e1"
        strokeWidth="1.5"
      />
      <circle cx="329" cy="104" r="34" fill="none" stroke="#0f4c5c" strokeWidth="2.5" />
      <circle cx="329" cy="104" r="22" fill="url(#amberPrism)" fillOpacity="0.18" />
      <path
        d="M329 88 L343 96 V110 C343 118 337 124 329 127 C321 124 315 118 315 110 V96 Z"
        fill="url(#tealSlab)"
      />
      <path
        d="M323 107 l4 4 l9 -9"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="275" y="156" width="108" height="8" rx="4" fill="#0f172a" fillOpacity="0.16" />
      <rect x="295" y="172" width="68" height="6" rx="3" fill="#0f172a" fillOpacity="0.1" />

      <circle cx="512" cy="120" r="56" fill="none" stroke="#b45309" strokeWidth="1.5" strokeDasharray="5 5" />
      <circle cx="512" cy="120" r="36" fill="#ffffff" stroke="#e2dfd7" strokeWidth="1.5" />
      <rect x="498" y="114" width="28" height="20" rx="4" fill="url(#amberPrism)" />
      <path
        d="M504 114 V108 C504 103 508 100 512 100 C516 100 520 103 520 108 V114"
        fill="none"
        stroke="#0f172a"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function EmptyVaultIllustration(): JSX.Element {
  return (
    <svg
      viewBox="0 0 180 120"
      width="160"
      height="108"
      role="img"
      aria-label="Empty encrypted offer vault"
    >
      <rect x="24" y="24" width="132" height="80" rx="12" fill="#f1efe9" stroke="#e2dfd7" strokeWidth="1.5" />
      <rect x="42" y="14" width="96" height="72" rx="10" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
      <rect x="58" y="32" width="44" height="7" rx="3.5" fill="#0f4c5c" fillOpacity="0.25" />
      <rect x="58" y="46" width="64" height="6" rx="3" fill="#0f172a" fillOpacity="0.12" />
      <rect x="58" y="58" width="52" height="6" rx="3" fill="#0f172a" fillOpacity="0.12" />
      <circle cx="132" cy="78" r="18" fill="#0f4c5c" />
      <path
        d="M125 78 l5 5 l10 -10"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
