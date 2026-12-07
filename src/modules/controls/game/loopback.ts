// Nur lokale Ziele erlaubt: das Tool spricht ausschließlich mit dem Spiel auf demselben Rechner.
import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';

export class LoopbackError extends Error {}

type Lookup = (h: string) => Promise<{ address: string }[]>;
const defaultLookup: Lookup = (h) => dnsLookup(h, { all: true });

function isLoopbackAddress(a: string): boolean {
  if (isIP(a) === 4) return /^127\.\d+\.\d+\.\d+$/.test(a);
  return a === '::1';
}

export async function resolveLoopback(host: string, lookup: Lookup = defaultLookup): Promise<string> {
  const fail = () => new LoopbackError(`Nur lokale Adressen erlaubt (127.0.0.1, ::1, localhost): ${host}`);
  if (host === '127.0.0.1') return '127.0.0.1';
  if (host === '::1') return '[::1]';
  if (host !== 'localhost') throw fail();
  let addrs: { address: string }[];
  try { addrs = await lookup(host); } catch { throw fail(); }
  if (addrs.length === 0 || !addrs.every((a) => isLoopbackAddress(a.address))) throw fail();
  const first = addrs[0]!.address;
  return isIP(first) === 6 ? `[${first}]` : first;
}
