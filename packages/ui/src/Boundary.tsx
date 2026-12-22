import {Component, type ReactNode} from 'react';

interface Props {
  /** What could not be shown: "This tab", "The page". */
  what: string;
  /** Closes the tab the fault is in, when it is in a tab. */
  onCloseTab?(): void;
  children: ReactNode;
}

/**
 * Catches a fault while what is inside it is drawn, and shows the fault in its place with a way
 * on: Reload, and Close This Tab when it is around a tab. Without one, a single fault takes the
 * whole page away. It is keyed by its tab where it is used, so the fault of one tab does not
 * follow to the next.
 */
export class Boundary extends Component<Props, {fault: unknown}> {
  state: {fault: unknown} = {fault: undefined};

  static getDerivedStateFromError(fault: unknown) {
    return {fault};
  }

  render() {
    const {fault} = this.state;
    if (fault === undefined) return this.props.children;
    return (
      <div className="empty" role="alert">
        <p>{this.props.what} could not be shown.</p>
        <p className="error">{String((fault as Error)?.message ?? fault)}</p>
        <p>
          <button onClick={() => window.location.reload()}>Reload</button> {this.props.onCloseTab && <button onClick={this.props.onCloseTab}>Close This Tab</button>}
        </p>
      </div>
    );
  }
}
