import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Component, type ErrorInfo, type ReactNode } from "react";
import "./styles.css";

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Application render error", { message: error.message, componentStack: info.componentStack });
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="fatal-state">
          <h1>Something went wrong</h1>
          <p>The tournament data could not be displayed. Refresh the page or try again later.</p>
          <button className="button button-primary" onClick={() => window.location.reload()}>Reload</button>
        </main>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </React.StrictMode>,
);
