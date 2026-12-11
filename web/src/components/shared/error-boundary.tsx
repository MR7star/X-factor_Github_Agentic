import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = { children: ReactNode };
type State = { hasError: boolean };

export class GlobalErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };
  static getDerivedStateFromError(): State {
    return { hasError: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep details out of the user interface and avoid sending them to telemetry.
    void error;
    void info;
  }
  render() {
    if (this.state.hasError) {
      return (
        <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-5 px-6 text-center">
          <AlertTriangle aria-hidden="true" className="size-8 text-warning" />
          <h1 className="text-2xl font-semibold">This page could not be displayed</h1>
          <p className="text-muted-foreground">
            A display error occurred. Return to the X-Factor start page and try again.
          </p>
          <Button asChild>
            <Link to="/">
              <RotateCcw aria-hidden="true" />
              Return to start
            </Link>
          </Button>
        </main>
      );
    }
    return this.props.children;
  }
}
