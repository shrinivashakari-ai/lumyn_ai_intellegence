import { Component, type ErrorInfo, type ReactNode } from "react"

interface PageErrorBoundaryProps {
  children: ReactNode
}

interface PageErrorBoundaryState {
  error: Error | null
}

export class PageErrorBoundary extends Component<
  PageErrorBoundaryProps,
  PageErrorBoundaryState
> {
  state: PageErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): PageErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Settings page failed to render", error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <main className="page-render-error" role="alert">
          <h1>Settings could not be displayed</h1>
          <p>
            The page encountered a frontend error. Reload the page to try again.
          </p>
          <details>
            <summary>Error details</summary>
            <pre>{this.state.error.message}</pre>
          </details>
          <button type="button" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </main>
      )
    }

    return this.props.children
  }
}
