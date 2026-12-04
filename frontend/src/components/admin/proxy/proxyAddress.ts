import type { Proxy } from '@/types'

/** A port follows a bracketed IPv6 literal in both the address cell and a proxy URL. */
export function proxyAddress({ host, port }: Pick<Proxy, 'host' | 'port'>): string {
  const hostname = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  return `${hostname}:${port}`
}
