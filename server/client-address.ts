/**
 * The address a connection comes from, for the per-address character limit. Behind a reverse proxy (Traefik in a
 * cluster, nginx on a VM) every request arrives from the proxy, so the limit would count the whole office as one
 * visitor. `TRUST_PROXY` names the proxies whose `X-Forwarded-For` header the server believes.
 */
import { BlockList, isIP } from 'node:net';

/** The proxies the server believes, or null when `X-Forwarded-For` is ignored (the default). */
export type TrustProxy = BlockList | null;

export type TrustProxyResult = { ok: true; trust: TrustProxy } | { ok: false; error: string };

/** Loopback and private ranges: what `TRUST_PROXY=1|true|private` trusts. */
const PRIVATE_RANGES: [string, number, 'ipv4' | 'ipv6'][] = [
  ['127.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['::1', 128, 'ipv6'],
  ['fc00::', 7, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
];

/** `::ffff:a.b.c.d` (an IPv4 address seen through an IPv6 socket) as `a.b.c.d`; anything else unchanged. */
function normalise(address: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  return mapped && isIP(mapped[1]) === 4 ? mapped[1] : address;
}

function family(address: string): 'ipv4' | 'ipv6' | undefined {
  const kind = isIP(address);
  return kind === 4 ? 'ipv4' : kind === 6 ? 'ipv6' : undefined;
}

function trusted(address: string, trust: BlockList): boolean {
  const kind = family(address);
  return kind !== undefined && trust.check(address, kind);
}

/**
 * The `TRUST_PROXY` setting: unset, empty, `0` or `false` = off; `1`, `true` or `private` = loopback and every private
 * range; otherwise a comma list of IP addresses and CIDR ranges (IPv4 and IPv6). A malformed entry is an error.
 */
export function parseTrustProxy(value: string | undefined): TrustProxyResult {
  const setting = (value ?? '').trim();
  const lower = setting.toLowerCase();
  if (lower === '' || lower === '0' || lower === 'false') return { ok: true, trust: null };
  const list = new BlockList();
  if (lower === '1' || lower === 'true' || lower === 'private') {
    for (const [net, prefix, kind] of PRIVATE_RANGES) list.addSubnet(net, prefix, kind);
    return { ok: true, trust: list };
  }
  for (const raw of setting.split(',')) {
    const entry = raw.trim();
    const [ip, prefixText, extra] = entry.split('/');
    const address = normalise(ip ?? '');
    const kind = family(address);
    const max = kind === 'ipv4' ? 32 : 128;
    if (!kind || extra !== undefined) return { ok: false, error: `TRUST_PROXY: "${entry}" is not an IP address or CIDR range` };
    if (prefixText === undefined) {
      list.addAddress(address, kind);
      continue;
    }
    const prefix = /^\d{1,3}$/.test(prefixText) ? Number(prefixText) : NaN;
    if (!(prefix >= 0 && prefix <= max)) return { ok: false, error: `TRUST_PROXY: "${entry}" is not an IP address or CIDR range` };
    list.addSubnet(address, prefix, kind);
  }
  return { ok: true, trust: list };
}

/**
 * The address to count a request against. With `trust` off this is the peer address. With it on, and only when the
 * peer itself is a trusted proxy, `X-Forwarded-For` (every header value, in order) is read from the right: trusted hops
 * are skipped and the first untrusted address is the client; when every hop is trusted the left-most one is used; an
 * entry that is not an IP address ends the walk at the last good hop. Entries a client wrote itself sit to the left of
 * what the proxy appended, so a forged left-most entry is never chosen.
 *
 * `private` trusts every private address, so a neighbouring pod or a machine on the same LAN that connects directly can
 * choose its own key. The result is for the rate limit only: it must never feed a sign-in or permission decision.
 */
export function clientAddress(remote: string | undefined, forwardedFor: string | string[] | undefined, trust: TrustProxy): string {
  if (remote === undefined) return '';
  let candidate = normalise(remote);
  if (!trust || !trusted(candidate, trust) || forwardedFor === undefined) return candidate;
  const hops = (Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor).split(',');
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = normalise(hops[i].trim());
    if (!family(hop)) break;
    if (!trusted(hop, trust)) return hop;
    candidate = hop;
  }
  return candidate;
}
