import { isDesktopApp } from "../platform";
import { ChevronLeft, ChevronRight, House, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useNav } from "../nav";
import { UpdateButton } from "./UpdateButton";

function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const win = getCurrentWindow();

  useEffect(() => {
    const update = () => void win.isMaximized().then(setMaximized);
    update();
    const stop = win.onResized(update);
    return () => void stop.then((f) => f());
  }, []);

  return (
    <div className="window-controls">
      <button aria-label="Minimize" onClick={() => void win.minimize()}>
        <svg viewBox="0 0 10 10"><path d="M0 5.5H10" /></svg>
      </button>
      <button aria-label={maximized ? "Restore" : "Maximize"} onClick={() => void win.toggleMaximize()}>
        <svg viewBox="0 0 10 10">
          {maximized ? <path d="M.5 2.5h7v7h-7ZM2.5 2.5v-2h7v7h-2" /> : <path d="M.5.5h9v9h-9Z" />}
        </svg>
      </button>
      <button aria-label="Close" className="close" onClick={() => void win.close()}>
        <svg viewBox="0 0 10 10"><path d="M0 0 10 10M10 0 0 10" /></svg>
      </button>
    </div>
  );
}

/** `plain` leaves only the logo and window buttons, for the sign-in screen. */
export function TitleBar({ plain = false }: { plain?: boolean }) {
  const { route, past, future, go, back, forward } = useNav();
  const input = useRef<HTMLInputElement>(null);
  const query = route.name === "search" ? route.query : "";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-left" data-tauri-drag-region>
        <svg className="logo" viewBox="0 0 24 24" aria-label="Sonara" role="img">
          <path d="M12 2.5c5-.4 9.300 3.400 9.200 8.700S18 21.300 12.200 21.200 3 17.500 3 12.200 7 3 12 2.500Z" opacity=".5" />
          <path d="M12.500 6c3.500-.2 5.700 2.400 5.500 5.600s-2.500 6-6 5.900-5.700-2.500-5.600-5.700S9 6.200 12.500 6Z" />
          <circle cx="11.800" cy="11.800" r="2" className="logo-dot" />
        </svg>
        {!plain && <>
        <button className="icon-button" aria-label="Back" disabled={!past.length} onClick={back}><ChevronLeft size={20} /></button>
        <button className="icon-button" aria-label="Forward" disabled={!future.length} onClick={forward}><ChevronRight size={20} /></button>
        </>}
      </div>
      {plain ? <div data-tauri-drag-region style={{ height: "100%" }} /> : <div className="titlebar-middle">
        <button className={`icon-button ${route.name === "home" ? "on" : ""}`} aria-label="Home" onClick={() => go({ name: "home" })}>
          <House size={18} />
        </button>
        <label className="search">
          <Search size={16} />
          <input
            ref={input} value={query} placeholder="Search your library" aria-label="Search your library" spellCheck={false} autoCorrect="off" enterKeyHint="search"
            onFocus={() => route.name !== "search" && go({ name: "search", query: "" })}
            onChange={(e) => go({ name: "search", query: e.target.value })}
          />
          {query ? (
            <button className="icon-button small" aria-label="Clear search" onClick={() => go({ name: "search", query: "" })}><X size={14} /></button>
          ) : (
            <kbd>Ctrl K</kbd>
          )}
        </label>
      </div>}
      <div className="titlebar-right" data-tauri-drag-region><UpdateButton />{isDesktopApp && <WindowControls />}</div>
    </header>
  );
}
