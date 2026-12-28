import { ThumbsUp } from "lucide-react";
import { setLiked, useLiked } from "../likes";
import type { Track } from "../media/types";

export function LikeButton({ track }: { track: Track }) {
  const liked = useLiked(track);
  return (
    <button className={`icon-button like ${liked ? "on" : ""}`} aria-pressed={liked}
      aria-label={liked ? `Unlike ${track.title}` : `Like ${track.title}`}
      onClick={() => void setLiked(track, !liked)}>
      <ThumbsUp size={17} fill={liked ? "currentColor" : "none"} />
    </button>
  );
}
