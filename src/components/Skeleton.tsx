import { known } from "../collections";
import type { Route } from "../nav";
import { hash } from "../random";
import { load } from "../storage";
import { greeting } from "../views/Home";
import { Header } from "../views/Collection";
import { pageTop } from "./pageTop";
import { Contours } from "./Contours";
import { TitleBar } from "./TitleBar";

const Bar = ({ width }: { width: number | string }) => <span className="bone bone-text" style={{ width }} />;
const many = (n: number, item: (i: number) => React.ReactNode) => Array.from({ length: n }, (_, i) => item(i));

function Songs({ album }: { album: boolean }) {
  return (
    <div className="page">
      {many(10, (i) => (
        <div className="bone-row" key={i}>
          {!album && <span className="bone bone-cover" />}
          <span><Bar width={`${34 + ((i * 17) % 30)}%`} /><Bar width={`${18 + ((i * 11) % 14)}%`} /></span>
        </div>
      ))}
    </div>
  );
}

const Cards = () => (
  <section className="shelf">
    <h2><Bar width={170} /></h2>
    <div className="cards one-row">{many(8, (i) => (
      <div className="card" key={i}><span className="bone bone-art" /><Bar width="75%" /><Bar width="50%" /></div>
    ))}</div>
  </section>
);

function HomeSkeleton() {
  return (
    <>
      <section className="home-top" ref={pageTop("#251d43")}>
        <Contours seed={hash("home")} feature={330} />
        <h1>{greeting()}</h1>
        <div className="tiles">{many(8, (i) => <div className="tile bone-tile" key={i} />)}</div>
      </section>
      <Cards />
      <Cards />
    </>
  );
}

/** The outline of a page while it loads, with everything that's already known filled in. */
export function Skeleton({ route }: { route: Route }) {
  if (route.name === "home") return <HomeSkeleton />;
  if (route.name === "search") return <div className="search-page"><Cards /></div>;
  if (!("id" in route)) return null;
  const item = known(route.id);
  return (
    <>
      {item ? (
        <Header item={item}><Bar width={150} /></Header>
      ) : (
        <header className="hero hero-blank">
          <span className="cover bone" />
          <div className="hero-text"><h1><Bar width="60%" /></h1><div className="facts"><Bar width={150} /></div></div>
        </header>
      )}
      <Songs album={route.name === "album"} />
    </>
  );
}

/** Fills the window while Sonara finds the server, so it opens looking like itself. */
export function AppSkeleton() {
  return (
    <div className="app" aria-busy="true">
      <TitleBar plain />
      <div className="middle"><nav className="sidebar only-wide" style={{ width: load("sidebarWidth", 288) }} /><main className="main"><HomeSkeleton /></main></div>
      <footer className="player" />
      <nav className="phone-tabs only-phone" />
    </div>
  );
}
