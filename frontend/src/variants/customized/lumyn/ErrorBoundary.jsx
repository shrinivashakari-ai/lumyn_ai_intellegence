import React from "react";
import { clearAuthSession } from "./lib/authSession";

export const redirectFlagKey = "lumynRedirectInProgress";

let redirectInProgress = false;

export function redirectToLogin() {
  if (typeof window === "undefined") return;
  if (redirectInProgress || sessionStorage.getItem(redirectFlagKey)) return;

  redirectInProgress = true;
  sessionStorage.setItem(redirectFlagKey, "1");
  clearAuthSession();

  if (window.location.pathname === "/login" || window.location.pathname === "/login-1") {
    redirectInProgress = false;
    sessionStorage.removeItem(redirectFlagKey);
    return;
  }

  window.location.replace("/login");
}

export default class LumynErrorBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("Lumyn frontend failed to render", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <main role="alert" className="page-render-error">
          <h1>The application could not be displayed</h1>
          <p>Reload the page to try again.</p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </main>
      );
    }

    return this.props.children;
  }
}
