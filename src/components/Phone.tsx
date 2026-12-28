import { House, Library, ListMusic } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useNav } from "../nav";

const query = window.matchMedia("(max-width: 700px)");

/** True while the window is as narrow as a phone. Matches the rule in styles.css. */
export const usePhone = () =>
  useSyncExternalStore(
    (changed) => {
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => query.matches,
  );

export function PhoneTabs({ queueOpen, onQueue }: { queueOpen: boolean; onQueue(open: boolean): void }) {
  const { route, go } = useNav();
  const visit = (name: "home" | "library") => {
    onQueue(false);
    go({ name });
  };
  const on = (name: string) => (!queueOpen && route.name === name ? "on" : "");
  return (
    <nav className="phone-tabs" aria-label="Main">
      <button className={on("home")} onClick={() => visit("home")}><House size={21} />Home</button>
      <button className={on("library")} onClick={() => visit("library")}><Library size={21} />Library</button>
      <button className={queueOpen ? "on" : ""} onClick={() => onQueue(!queueOpen)}><ListMusic size={21} />Queue</button>
    </nav>
  );
}
