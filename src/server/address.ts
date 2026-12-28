/** True for addresses that only exist on a home network or a private VPN. */
export function isPrivate(url: string): boolean {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host.includes(":")) return host === "::1" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  if (/^\d+(\.\d+){3}$/.test(host)) {
    const [a, b] = host.split(".").map(Number);
    return (
      a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
    );
  }
  return !host.includes(".") || /\.(local|lan|home|internal|localhost|home\.arpa|ts\.net)$/.test(host);
}

/** Drops what people paste along with an address, such as /web/#/home. */
export function tidy(input: string): string {
  return input.trim().replace(/[?#].*$/, "").replace(/\/web(\/index\.html)?\/?$/i, "").replace(/\/+$/, "");
}

/** Full addresses to try for what someone typed, best first. */
export function candidates(input: string): string[] {
  const text = tidy(input);
  const typedScheme = /^(https?):\/\//i.exec(text)?.[1].toLowerCase();
  const rest = text.replace(/^[a-z]+:\/\//i, "");
  const slash = rest.indexOf("/");
  const host = slash < 0 ? rest : rest.slice(0, slash);
  const path = slash < 0 ? "" : rest.slice(slash);
  const list: string[] = [];
  const add = (scheme: string, port = "") => list.push(`${scheme}://${host}${port}${path}`);
  if (!host || !URL.canParse(`http://${host}`)) return [];

  const hasPort = /:\d+$/.test(host);
  if (typedScheme) {
    add(typedScheme);
    if (!hasPort) add(typedScheme, typedScheme === "https" ? ":8920" : ":8096");
  } else if (hasPort) {
    const order = isPrivate(`http://${host}`) ? ["http", "https"] : ["https", "http"];
    order.forEach((scheme) => add(scheme));
  } else if (isPrivate(`http://${host}`)) {
    add("http", ":8096");
    add("https");
    add("http");
  } else {
    add("https");
    add("https", ":8920");
    add("http");
    add("http", ":8096");
  }
  return list;
}
