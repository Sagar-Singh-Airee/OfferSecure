# Accessibility checklist

The responsive web app uses semantic `main`, `header`, `nav`, form labels, native controls, status/alert announcements, a skip link, visible `:focus-visible` treatment, 44px minimum targets, text-plus-color trust badges, and a standard keyboard-accessible file input alongside drag-and-drop. Its 320px breakpoint collapses desktop grids, navigation, and record rows into one-column mobile layouts; reduced-motion preferences disable transitions.

Build and lint checks run in CI. Before accepting real users, record an axe scan and keyboard/screen-reader checks for candidate upload/share/revoke/report, HR issuance, verifier lookup, moderator transitions, sign-in failure, and public verification. These manual assistive-technology checks remain a release gate rather than an unverified claim.
