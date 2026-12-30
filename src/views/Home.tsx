import { device } from "../platform";
import { Card, Tile } from "../components/Card";
import { Contours } from "../components/Contours";
import type { HomeFeed } from "../media/types";
import { useSession } from "../server/session";
import { pageTop } from "../components/pageTop";
import { hash } from "../random";

export function greeting() {
  const hour = new Date().getHours();
  if (hour < 5) return "Up late";
  if (hour < 12) return "Good morning";
  return hour < 18 ? "Good afternoon" : "Good evening";
}

export function Home({ feed }: { feed: HomeFeed }) {
  const away = useSession((s) => s.away);
  return (
    <>
      <section className="home-top" ref={pageTop("#251d43")}>
        <Contours seed={hash("home")} feature={330} />
        <h1>{greeting()}</h1>
        {away && <p className="home-note">You're offline, so this is what's on your {device}. The rest comes back by itself.</p>}
        <div className="tiles">{feed.jumpBackIn.map((item) => <Tile key={item.id} item={item} />)}</div>
      </section>
      {feed.shelves.map((shelf) => (
        <section className="shelf" key={shelf.id}>
          <h2>{shelf.title}</h2>
          <div className="cards one-row">{shelf.items.map((item) => <Card key={item.id} item={item} />)}</div>
        </section>
      ))}
    </>
  );
}
