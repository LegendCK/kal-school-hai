// Route-level error boundary (FRONTEND 6). Shows a plain message; never the error text, which may hold internals.
import { Component, type ReactNode } from 'react';
import { Translation } from 'react-i18next';

export class RouteErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Translation>
        {(t) => (
          <section role="alert" aria-labelledby="page-title">
            <h1 id="page-title" className="text-[28px] font-bold leading-9">{t('routeError.title')}</h1>
            <p className="mt-4">{t('routeError.body')}</p>
            <p className="mt-6"><a href="/" className="text-primary underline">{t('routeError.home')}</a></p>
          </section>
        )}
      </Translation>
    );
  }
}
