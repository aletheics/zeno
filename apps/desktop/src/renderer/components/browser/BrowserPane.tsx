import { ArrowLeft, ArrowRight, Globe, RotateCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { t, type Locale } from "@/lib/i18n.ts";
import { cn } from "@/lib/utils.ts";
import { BROWSER_BLANK_URL, displayBrowserUrl, normalizeBrowserInput } from "@/lib/browser-url.ts";

interface BrowserWebviewElement extends HTMLElement {
  loadURL(url: string): Promise<void>;
  goBack(): void;
  goForward(): void;
  reload(): void;
  stop(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  getURL(): string;
}

type WebviewEvent = Event & {
  errorCode?: number;
  errorDescription?: string;
  isMainFrame?: boolean;
  title?: string;
  url?: string;
};

function formatErrorDescription(event: WebviewEvent, locale: Locale): string {
  const code = typeof event.errorCode === "number" ? event.errorCode : undefined;
  const description =
    typeof event.errorDescription === "string" && event.errorDescription.trim()
      ? event.errorDescription.trim()
      : t(locale, "workspace.browser.loadFailed");
  return code !== undefined && code !== -3 ? `${description} (${code})` : description;
}

/**
 * Embedded browser panel built on an Electron <webview> guest. Security is
 * enforced in main (`will-attach-webview` + webview webContents guards): only
 * http(s) URLs attach, no preload, no popups. Inspired by Orca's browser pane
 * chrome (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export function BrowserPane({ locale }: { locale: Locale }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const webviewRef = useRef<BrowserWebviewElement | null>(null);
  const [input, setInput] = useState("");
  const [url, setUrl] = useState(BROWSER_BLANK_URL);
  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);

  const syncHistory = useCallback(() => {
    const wv = webviewRef.current;
    if (!wv) return;
    try {
      setCanGoBack(wv.canGoBack());
      setCanGoForward(wv.canGoForward());
    } catch {
      setCanGoBack(false);
      setCanGoForward(false);
    }
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const webview = document.createElement("webview") as BrowserWebviewElement;
    webview.setAttribute("src", BROWSER_BLANK_URL);
    webview.setAttribute("partition", "persist:zeno-browser");
    webview.className = "zeno-browser-guest h-full w-full border-0 bg-background";
    container.appendChild(webview);
    webviewRef.current = webview;

    const onStartLoading = () => {
      setLoading(true);
      setError(null);
    };
    const onStopLoading = () => {
      setLoading(false);
      syncHistory();
    };
    const onNavigate = (event: WebviewEvent) => {
      const next = typeof event.url === "string" ? event.url : webview.getURL();
      setUrl(next);
      setInput(displayBrowserUrl(next));
      syncHistory();
    };
    const onTitle = (event: WebviewEvent) => {
      if (typeof event.title === "string") setTitle(event.title);
    };
    const onFailLoad = (event: WebviewEvent) => {
      if (event.isMainFrame === false) return;
      setLoading(false);
      setError(formatErrorDescription(event, locale));
    };
    webview.addEventListener("did-start-loading", onStartLoading);
    webview.addEventListener("did-stop-loading", onStopLoading);
    webview.addEventListener("did-navigate", onNavigate);
    webview.addEventListener("did-navigate-in-page", onNavigate);
    webview.addEventListener("page-title-updated", onTitle);
    webview.addEventListener("did-fail-load", onFailLoad);

    return () => {
      webview.removeEventListener("did-start-loading", onStartLoading);
      webview.removeEventListener("did-stop-loading", onStopLoading);
      webview.removeEventListener("did-navigate", onNavigate);
      webview.removeEventListener("did-navigate-in-page", onNavigate);
      webview.removeEventListener("page-title-updated", onTitle);
      webview.removeEventListener("did-fail-load", onFailLoad);
      webviewRef.current = null;
      webview.remove();
    };
  }, [locale, syncHistory]);

  const navigate = useCallback(
    (raw: string) => {
      const next = normalizeBrowserInput(raw);
      if (!next) {
        setError(t(locale, "workspace.browser.invalidUrl"));
        return;
      }
      setError(null);
      setUrl(next);
      setInput(displayBrowserUrl(next));
      const wv = webviewRef.current;
      if (!wv) return;
      void wv.loadURL(next).catch((reason: unknown) => {
        setLoading(false);
        setError(reason instanceof Error ? reason.message : String(reason));
      });
    },
    [locale],
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    navigate(input);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-testid="browser-pane">
      <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5">
        <button
          type="button"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35"
          title={t(locale, "workspace.browser.back")}
          aria-label={t(locale, "workspace.browser.back")}
          disabled={!canGoBack}
          onClick={() => webviewRef.current?.goBack()}
        >
          <ArrowLeft className="size-4" />
        </button>
        <button
          type="button"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35"
          title={t(locale, "workspace.browser.forward")}
          aria-label={t(locale, "workspace.browser.forward")}
          disabled={!canGoForward}
          onClick={() => webviewRef.current?.goForward()}
        >
          <ArrowRight className="size-4" />
        </button>
        <button
          type="button"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          title={
            loading ? t(locale, "workspace.browser.stop") : t(locale, "workspace.browser.reload")
          }
          aria-label={
            loading ? t(locale, "workspace.browser.stop") : t(locale, "workspace.browser.reload")
          }
          onClick={() => {
            if (loading) webviewRef.current?.stop();
            else webviewRef.current?.reload();
          }}
        >
          {loading ? <X className="size-4" /> : <RotateCw className="size-4" />}
        </button>
        <form className="flex min-w-0 flex-1 items-center" onSubmit={onSubmit}>
          <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-card px-2">
            <Globe className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="text"
              inputMode="url"
              spellCheck={false}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={t(locale, "workspace.browser.placeholder")}
              aria-label={t(locale, "workspace.browser.addressLabel")}
              data-testid="browser-address"
              className="h-full min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
            <button
              type="submit"
              className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              title={t(locale, "workspace.browser.go")}
              aria-label={t(locale, "workspace.browser.go")}
            >
              <Search className="size-3.5" />
            </button>
          </div>
        </form>
      </div>
      {loading ? (
        <div className="h-0.5 w-full animate-pulse bg-primary" role="progressbar" />
      ) : null}
      {error ? (
        <div
          className="flex items-center justify-between gap-3 border-b border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
          role="alert"
          data-testid="browser-error"
        >
          <span className="min-w-0 truncate">{error}</span>
          <button
            type="button"
            className="shrink-0 font-medium underline underline-offset-2"
            onClick={() => navigate(url)}
          >
            {t(locale, "appError.retry")}
          </button>
        </div>
      ) : null}
      <div
        ref={containerRef}
        className={cn("relative min-h-0 flex-1 bg-background")}
        data-testid="browser-guest-host"
        data-title={title}
      />
    </div>
  );
}
