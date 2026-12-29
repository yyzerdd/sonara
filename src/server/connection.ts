import { NetworkError, request, type Reply, type RequestOptions } from "./transport";

/** What a server says about itself before anyone signs in. */
export interface ServerInfo {
  id: string;
  name: string;
  version: string;
  /** The address that answered. */
  address: string;
}

export type Probe = (address: string, timeoutMs: number) => Promise<ServerInfo>;

/** How long the main address has to answer before the home one is considered. */
const HEAD_START = 2500;
const TIMEOUT = 12000;

/**
 * One server and the best way to reach it. That's the address the user signed
 * in with, unless it doesn't answer and the same server is known to be on this
 * network, as when the internet is down at home.
 *
 * An address must identify itself as the right server before anything signed
 * is sent to it: 192.168.1.10 is a different machine on someone else's wifi.
 */
export class Connection {
  active: string | null = null;
  private looking: Promise<string> | null = null;

  constructor(
    readonly serverId: string,
    readonly main: string,
    /** Learned on its own. See learnHome in session.ts. */
    public home: string | undefined,
    private readonly probe: Probe,
    private readonly onLocated: (address: string, info: ServerInfo) => void,
    private readonly onLost: () => void,
  ) {}

  /** Finds the best address right now. */
  locate(): Promise<string> {
    this.looking ??= this.look()
      .catch((error: unknown) => {
        this.onLost();
        throw error;
      })
      .finally(() => (this.looking = null));
    return this.looking;
  }

  private async check(address: string) {
    const info = await this.probe(address, TIMEOUT);
    if (info.id !== this.serverId) throw new NetworkError("unreachable");
    return { address, info };
  }

  private async look(): Promise<string> {
    const viaMain = this.check(this.main);
    const { address, info } = this.home ? await this.either(viaMain, this.check(this.home)) : await viaMain;
    this.active = address;
    this.onLocated(address, info);
    return address;
  }

  private async either<T>(main: Promise<T>, home: Promise<T>): Promise<T> {
    home.catch(() => {}); // Only matters if main fails too.
    const late = new Promise<"late">((resolve) => setTimeout(() => resolve("late"), HEAD_START));
    try {
      const first = await Promise.race([main, late]);
      if (first !== "late") return first;
    } catch (error) {
      // An untrusted certificate is a warning, not a reason to look elsewhere.
      if (error instanceof NetworkError && error.reason === "certificate") throw error;
      return home.catch(() => Promise.reject(error));
    }
    return Promise.any([main, home]).catch(() => main);
  }

  async request(path: string, options: RequestOptions): Promise<Reply> {
    const address = this.active ?? (await this.locate());
    try {
      return await request(address + path, options);
    } catch (error) {
      if (!(error instanceof NetworkError)) throw error;
      // The laptop may have changed networks. Look again, then try once more.
      return request((await this.locate()) + path, options);
    }
  }
}
