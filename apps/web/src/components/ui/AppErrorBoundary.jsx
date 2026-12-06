import { Component } from "react";
import { reportClientError } from "../../observability/clientErrors";

export default class AppErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("Application render failed", error, info.componentStack);
    reportClientError(error, "react_boundary");
  }

  render() {
    if (this.state.error) {
      const message = String(this.state.error?.message || "Error tidak diketahui").slice(0, 240);
      return (
        <main
          role="alert"
          style={{
            minHeight: "100vh",
            display: "grid",
            placeItems: "center",
            padding: 24,
            background: "#f4f1e9",
            color: "#25362b",
            fontFamily: "system-ui, sans-serif",
          }}
        >
          <section
            style={{
              width: "min(100%, 440px)",
              padding: 24,
              borderRadius: 20,
              background: "#fff",
              boxShadow: "0 12px 40px rgba(31, 48, 36, .12)",
            }}
          >
            <h1 style={{ margin: "0 0 10px", fontSize: 20 }}>Aplikasi mengalami kendala</h1>
            <p style={{ margin: "0 0 14px", lineHeight: 1.55 }}>
              Muat ulang halaman. Kalau layar ini muncul lagi, kirim screenshot ini ke kami.
            </p>
            <pre
              style={{
                overflowWrap: "anywhere",
                whiteSpace: "pre-wrap",
                padding: 12,
                borderRadius: 10,
                background: "#f5f6f3",
                fontSize: 12,
              }}
            >
              {message}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                minHeight: 44,
                marginTop: 12,
                padding: "0 18px",
                border: 0,
                borderRadius: 12,
                background: "#3f5944",
                color: "#fff",
                fontWeight: 700,
              }}
            >
              Muat ulang
            </button>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
