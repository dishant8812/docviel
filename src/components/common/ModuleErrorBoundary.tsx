import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  moduleName: string;
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ModuleErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred in this module.',
    };
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="rounded-2xl border border-[#FECACA] bg-[#FFF1F0] p-6 sm:p-8 text-[#0F172A] shadow-sm"
        >
          <div className="flex items-start gap-4">
            <div className="rounded-xl bg-white p-2.5 border border-[#FECACA] text-[#DC2626] shrink-0">
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-3">
              <h2 className="text-lg font-semibold text-[#0F172A]">
                {this.props.moduleName} encountered a local error
              </h2>
              <p className="text-sm text-[#334155]">
                Other DOCVEIL modules remain unaffected. Details: {this.state.errorMessage}
              </p>
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-2 rounded-xl bg-[#0EA5E9] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0284C7] transition-colors"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Reload {this.props.moduleName}</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
