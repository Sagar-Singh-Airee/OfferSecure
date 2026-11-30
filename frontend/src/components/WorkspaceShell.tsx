import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { authApi, type User } from "../api";
import { copy } from "../copy";

/**
 * Persistent authenticated workspace shell with role-filtered navigation and accessible mobile drawer.
 */
function workspaceNavLabel(role: User["role"]): string {
  if (role === "HR_ADMIN") return copy.nav.issuer;
  if (role === "VERIFIER") return copy.nav.verifier;
  return copy.nav.moderation;
}

export function WorkspaceShell({
  token,
  user,
  signOut,
  children,
}: {
  token: string;
  user: User;
  signOut: () => void;
  children: ReactNode;
}): JSX.Element {
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  async function logout(): Promise<void> {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await authApi.logout(token).catch(() => undefined);
      signOut();
      navigate("/");
    } finally {
      if (mountedRef.current) {
        setSigningOut(false);
      }
    }
  }

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="app-shell">
      <a className="skip" href="#main-content">
        {copy.skip}
      </a>
      <aside className="sidebar">
        <div className="sidebar-top-row">
          <NavLink className="brand brand--compact" to="/" onClick={closeMenu}>
            <span className="brand-mark" aria-hidden="true">
              O
            </span>
            <span className="brand-wordmark">{copy.appName}</span>
          </NavLink>

          <button
            ref={menuBtnRef}
            type="button"
            className="secondary sidebar-menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="workspace-nav"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? "Close" : "Menu"}
          </button>
        </div>

        <div id="workspace-nav" className={`sidebar-collapse ${menuOpen ? "is-open" : ""}`}>
          <nav className="sidebar-nav" aria-label="Primary navigation">
            {(user.role === "CANDIDATE" || user.role === "HR_ADMIN") && (
              <>
                <NavLink to="/" onClick={closeMenu}>
                  {copy.nav.verify}
                </NavLink>
                <NavLink to="/offers" onClick={closeMenu}>
                  {copy.nav.offers}
                </NavLink>
              </>
            )}
            {user.role === "CANDIDATE" && (
              <>
                <NavLink to="/passport" onClick={closeMenu}>
                  {copy.nav.passport}
                </NavLink>
                <NavLink to="/report" onClick={closeMenu}>
                  {copy.nav.reports}
                </NavLink>
                <NavLink to="/workspace" onClick={closeMenu}>
                  {copy.nav.account}
                </NavLink>
              </>
            )}
            {user.role !== "CANDIDATE" && (
              <NavLink to="/workspace" onClick={closeMenu}>
                {workspaceNavLabel(user.role)}
              </NavLink>
            )}
            {user.role === "SYSTEM_ADMIN" && (
              <NavLink to="/admin" onClick={closeMenu}>
                System Admin
              </NavLink>
            )}
            <NavLink to="/account" onClick={closeMenu}>
              Sessions &amp; Security
            </NavLink>
          </nav>

          <div className="sidebar-footer">
            <div className="account-summary">
              <strong className="account-email">{user.email}</strong>
              <span className="account-meta">{user.role.replace("_", " ")}</span>
            </div>
            <button className="secondary" type="button" disabled={signingOut} onClick={() => void logout()}>
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      </aside>

      {children}
    </div>
  );
}
