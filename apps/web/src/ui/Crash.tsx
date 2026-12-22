import { Component, type ReactNode } from 'react';

const RELOADED = 'threadbuz.reloaded.v1';
/** After a release, an open tab may ask for a file that no longer exists. One reload brings the current version. */
const isOldRelease = (error: Error) => /dynamically imported module|module script failed|error loading/i.test(error.message);

export class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error) {
    if (!isOldRelease(error)) return;
    try {
      const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem(RELOADED, String(Date.now()));
      location.reload();
    } catch {
      // Without storage the button below does the same.
    }
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="account alone">
        <main className="account-card surface" role="alert">
          <h1>Something went wrong</h1>
          <p className="lead">This page stopped working. Reload it to continue. Drafts and unsent messages are kept in this browser.</p>
          <button type="button" className="btn primary wide" onClick={() => location.reload()}>Reload</button>
        </main>
      </div>
    );
  }
}
