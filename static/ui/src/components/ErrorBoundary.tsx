import React from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[PointZero UI] Unhandled render error:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          margin: '24px auto',
          maxWidth: 640,
          padding: 20,
          borderRadius: 8,
          border: '1px solid #DE350B',
          background: '#FFEBE6',
          color: '#172B4D',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        }}
      >
        <h3 style={{ marginTop: 0, color: '#BF2600' }}>
          PointZero Control Room encountered a display error
        </h3>
        <p style={{ marginBottom: 12 }}>
          Your Jira issues and SHA-256 cutover audit trail in Forge SQL remain intact.
          Retry rendering or reload the panel.
        </p>
        <pre
          style={{
            padding: 10,
            borderRadius: 4,
            background: '#FFFFFF',
            border: '1px solid #FFBDAD',
            overflowX: 'auto',
            fontSize: 12,
            marginBottom: 16,
          }}
        >
          {this.state.error.message || 'Unknown UI error'}
        </pre>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="pz-btn pz-btn-primary"
            onClick={() => this.setState({ error: null })}
          >
            Retry View
          </button>
          <button
            type="button"
            className="pz-btn"
            onClick={() => window.location.reload()}
          >
            Reload Control Room
          </button>
        </div>
      </div>
    );
  }
}
