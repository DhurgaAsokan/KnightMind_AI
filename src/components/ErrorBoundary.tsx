import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected application error occurred.',
    };
  }

  override render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      const trimmed = friendly.trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const parsed = JSON.parse(trimmed) as { error?: string };
          friendly =
            typeof parsed.error === 'string' && parsed.error
              ? parsed.error
              : 'Something went wrong while loading your data. Please try again.';
        } catch {
          friendly = 'Something went wrong while loading your data. Please try again.';
        }
      }
      if (friendly.includes('permission-denied') || friendly.includes('Missing or insufficient permissions')) {
        friendly = 'Your session cannot access this record right now. Please sign in again or verify your account.';
      } else if (friendly.length > 220 || /\n\s+at\s+/.test(friendly)) {
        friendly = 'An unexpected error occurred. Please try again.';
      }
      return (
        <div className="min-h-screen km-canvas-bg flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-6 shadow-sm">
            <h2 className="text-xl font-semibold text-[#0F2A52] mb-2">
              Something went wrong
            </h2>
            <p className="text-sm text-[#475569] mb-5 leading-relaxed">{friendly}</p>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: '' })}
                className="px-4 py-2 bg-[#D4AF37] text-[#0B2545] text-sm font-bold rounded-lg hover:bg-[#E2C258] transition-colors"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.href = '/';
                }}
                className="px-4 py-2 bg-[#0B2545] text-[#FFFFFF] text-sm font-semibold rounded-lg hover:bg-[#133C73] transition-colors"
              >
                Return to Home
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
