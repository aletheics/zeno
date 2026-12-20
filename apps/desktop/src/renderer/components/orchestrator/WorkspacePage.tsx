import { FileText, Folder, Globe, Search } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { GitContextInfo } from "@zeno/contracts";
import { BrowserPane } from "@/components/browser/BrowserPane.tsx";
import { LoadingSpinner } from "@/components/ui/loading-spinner.tsx";
import { t, type Locale } from "@/lib/i18n.ts";
import { cn } from "@/lib/utils.ts";
import { useShellStore } from "../../store/shell-store.ts";

function WorkspaceFilesPanel({ locale, cwd }: { locale: Locale; cwd: string | undefined }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<
    Array<{ path: string; relative: string; kind: "file" | "folder" }>
  >([]);
  const [searching, setSearching] = useState(false);
  const [gitContext, setGitContext] = useState<GitContextInfo | undefined>(undefined);

  useEffect(() => {
    if (!cwd) {
      setGitContext(undefined);
      return;
    }
    let cancelled = false;
    void window.zeno.workspace
      .getGitContext(cwd)
      .then((context) => {
        if (!cancelled) setGitContext(context);
      })
      .catch(() => {
        if (!cancelled) setGitContext(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  useEffect(() => {
    if (!cwd || !query.trim()) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void window.zeno.workspace
        .searchPaths(query, { cwd, limit: 40 })
        .then((items) => {
          if (!cancelled) {
            setResults(items);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResults([]);
            setSearching(false);
          }
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cwd, query]);

  const onSubmit = (event: FormEvent) => event.preventDefault();

  if (!cwd) {
    return (
      <p className="px-4 py-6 text-xs text-muted-foreground" data-testid="workspace-no-cwd">
        {t(locale, "workspace.files.noWorkspace")}
      </p>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="workspace-files">
      <div className="border-b border-border px-3 py-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Folder className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate" title={cwd}>
            {gitContext?.worktree ?? cwd}
          </span>
          {gitContext?.branch ? (
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
              {gitContext.branch}
            </span>
          ) : null}
        </div>
        <form className="mt-2 flex items-center gap-1.5" onSubmit={onSubmit}>
          <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-card px-2">
            {searching ? (
              <LoadingSpinner className="size-3.5 shrink-0" />
            ) : (
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t(locale, "workspace.files.searchPlaceholder")}
              aria-label={t(locale, "workspace.files.searchPlaceholder")}
              data-testid="workspace-file-search"
              className="h-full min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
          </div>
        </form>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {!query.trim() ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            {t(locale, "workspace.files.hint")}
          </p>
        ) : results.length === 0 && !searching ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            {t(locale, "workspace.files.noResults")}
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {results.map((item) => (
              <li key={item.path}>
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
                  title={item.path}
                  onClick={() => void window.zeno.workspace.openFile(item.path)}
                >
                  {item.kind === "folder" ? (
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.relative}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Workspace page: embedded browser (Orca-inspired) and a real project file
 * search panel backed by the main-process workspace search IPC.
 */
export function WorkspacePage(): React.JSX.Element {
  const locale = useShellStore((s) => s.locale);
  const cwd = useShellStore((s) => s.snapshot?.cwd);
  const [tab, setTab] = useState<"browser" | "files">("browser");

  const tabClass = (active: boolean) =>
    cn(
      "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
      active
        ? "bg-accent text-foreground"
        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
    );

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden" data-testid="workspace-page">
      <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-foreground">
            {t(locale, "workspace.title")}
          </h1>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {t(locale, "workspace.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-border p-0.5">
          <button
            type="button"
            className={tabClass(tab === "browser")}
            data-testid="workspace-tab-browser"
            data-active={tab === "browser" ? "true" : "false"}
            onClick={() => setTab("browser")}
          >
            <Globe className="size-3.5" />
            {t(locale, "workspace.browser")}
          </button>
          <button
            type="button"
            className={tabClass(tab === "files")}
            data-testid="workspace-tab-files"
            data-active={tab === "files" ? "true" : "false"}
            onClick={() => setTab("files")}
          >
            <Folder className="size-3.5" />
            {t(locale, "workspace.files")}
          </button>
        </div>
      </header>
      <div className="min-h-0 flex-1">
        {tab === "browser" ? (
          <BrowserPane locale={locale} />
        ) : (
          <WorkspaceFilesPanel locale={locale} cwd={cwd} />
        )}
      </div>
    </section>
  );
}
