/** Tells the scroller what color a page begins with, to show behind it when it's pulled down. */
export const pageTop = (color: string) => (el: HTMLElement | null) =>
  el?.closest<HTMLElement>(".main")?.style.setProperty("--top", color);
