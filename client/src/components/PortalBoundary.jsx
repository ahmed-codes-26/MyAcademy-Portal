import { Component } from 'react';

export function LoadError() {
  return (
    <main role="alert" className="mx-auto max-w-md p-8 text-slate-900">
      <h1 className="text-xl font-bold">MyAcademy couldn’t open this page</h1>
      <p className="my-4">Check your connection and reload the portal.</p>
      <button className="rounded-lg bg-amber-500 px-4 py-2 font-semibold" onClick={() => window.location.reload()}>
        Reload page
      </button>
      <a className="ml-4 underline" href="/login">Return to sign in</a>
    </main>
  );
}

export class PortalBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <LoadError /> : this.props.children; }
}
