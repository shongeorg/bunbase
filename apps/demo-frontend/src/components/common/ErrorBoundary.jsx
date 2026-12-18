import { Component } from "react";

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("[bunbase-console] unhandled UI error", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="boot-screen">
          <div className="card boot-card">
            <p className="eyebrow">Unexpected error</p>
            <h1>The console hit a rendering error</h1>
            <p className="muted">
              {this.state.error instanceof Error ? this.state.error.message : String(this.state.error)}
            </p>
            <div className="row gap-sm">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => this.setState({ error: null })}
              >
                Try again
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => window.location.reload()}>
                Reload page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
