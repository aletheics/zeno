// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { RecoverableRenderErrorBoundary } from "./RecoverableRenderErrorBoundary.tsx";

afterEach(cleanup);

function baseProps() {
  return {
    boundaryId: "test",
    title: "Something broke",
    description: "Rest is fine",
    retryLabel: "Retry",
  } as const;
}

describe("RecoverableRenderErrorBoundary", () => {
  it("renders children normally when nothing throws", () => {
    render(
      <RecoverableRenderErrorBoundary {...baseProps()}>
        <div>healthy</div>
      </RecoverableRenderErrorBoundary>,
    );
    expect(screen.getByText("healthy")).toBeInTheDocument();
  });

  it("shows the fallback when a child throws and recovers on retry", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = true;
    function Flaky() {
      if (shouldThrow) throw new Error("render boom");
      return <div>recovered</div>;
    }
    const onReset = vi.fn();

    render(
      <RecoverableRenderErrorBoundary {...baseProps()} onReset={onReset}>
        <Flaky />
      </RecoverableRenderErrorBoundary>,
    );
    expect(screen.getByText("Something broke")).toBeInTheDocument();
    expect(screen.getByText("Rest is fine")).toBeInTheDocument();

    shouldThrow = false;
    fireEvent.click(screen.getByTestId("error-boundary-retry-test"));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText("recovered")).toBeInTheDocument();
    errorSpy.mockRestore();
  });

  it("resets automatically when resetKey changes", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    function Boom(): never {
      throw new Error("boom");
    }
    const { rerender } = render(
      <RecoverableRenderErrorBoundary {...baseProps()} resetKey="a">
        <Boom />
      </RecoverableRenderErrorBoundary>,
    );
    expect(screen.getByText("Something broke")).toBeInTheDocument();

    rerender(
      <RecoverableRenderErrorBoundary {...baseProps()} resetKey="b">
        <div>next page</div>
      </RecoverableRenderErrorBoundary>,
    );
    expect(screen.getByText("next page")).toBeInTheDocument();
    errorSpy.mockRestore();
  });

  it("supports a custom fallback renderer", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    function Boom(): never {
      throw new Error("boom");
    }
    render(
      <RecoverableRenderErrorBoundary
        {...baseProps()}
        fallback={({ error }) => <div>custom: {error?.message}</div>}
      >
        <Boom />
      </RecoverableRenderErrorBoundary>,
    );
    expect(screen.getByText("custom: boom")).toBeInTheDocument();
    errorSpy.mockRestore();
  });
});
