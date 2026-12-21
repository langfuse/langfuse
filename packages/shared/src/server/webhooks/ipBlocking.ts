import ipaddr from "ipaddr.js";
import { parseBlockedCidr } from "./parseBlockedCidr";

// Static deny-list (IPv4 + IPv6) for SSRF protection
const BLOCKED_CIDRS = [
  // IPv4
  "0.0.0.0/8", // "this network"
  "10.0.0.0/8", // RFC1918 private
  "100.64.0.0/10", // CG-NAT
  "127.0.0.0/8", // loopback
  "169.254.0.0/16", // link-local (includes AWS/GCP metadata)
  "172.16.0.0/12", // RFC1918 private
  "192.0.0.0/29", // IETF protocol
  "192.0.2.0/24", // TEST-NET-1
  "192.168.0.0/16", // RFC1918 private
  "198.18.0.0/15", // benchmark
  "198.51.100.0/24", // TEST-NET-2
  "203.0.113.0/24", // TEST-NET-3
  "224.0.0.0/4", // multicast
  "240.0.0.0/4", // future / reserved
  "255.255.255.255/32", // broadcast
  // IPv6
  "::/128", // unspecified
  "::1/128", // loopback
  "::ffff:0:0/96", // IPv4-mapped IPv6
  "fc00::/7", // unique-local
  "fe80::/10", // link-local
  "fec0::/10", // deprecated site-local (RFC 3879)
  "ff00::/8", // multicast
  "100::/64", // discard-only
  "64:ff9b::/96", // NAT64 IPv4 embedded in IPv6
  "64:ff9b:1::/48", // NAT64 IPv4 embedded in IPv6 (local-use)
  "::/96", // IPv4-compatible IPv6
  "2001::/32", // Teredo tunneling
  "2001:db8::/32", // doc
  "2002::/16", // IPv6 prefix for transmitting IPv6 to IPv4 via 6to4 tunneling
];

// Pre-parse blocked networks once for performance
const blockedNetworks = BLOCKED_CIDRS.map((cidr) => {
  const [addr, bits] = cidr.split("/");
  const parsed = ipaddr.parse(addr);
  return {
    network: parsed,
    kind: parsed.kind(),
    mask: parseInt(bits, 10),
  };
});

/**
 * Check if an IP address is blocked based on CIDR ranges
 */
export function isIPBlocked(
  ipString: string,
  whitelistedIPs: string[],
  whiteListedIpSegments: string[],
  blockedIpSegments: string[] = [],
): boolean {
  try {
    const cleanedIp = normalizeIPAddress(ipString);

    // Check if IP is in whitelist first
    if (whitelistedIPs.includes(cleanedIp)) {
      return false;
    }

    const ip = ipaddr.parse(cleanedIp);

    const whitelistedSegments = whiteListedIpSegments.map((cidr) => {
      const [addr, bits] = cidr.split("/");
      const parsed = ipaddr.parse(addr);
      return {
        network: parsed,
        kind: parsed.kind(),
        mask: parseInt(bits, 10),
      };
    });

    for (const { network, mask, kind } of whitelistedSegments) {
      if (ip.kind() !== kind) continue;
      if (ip.match(network, mask)) return false;
    }

    for (const cidr of blockedIpSegments ?? []) {
      if (ipMatchesCidr(ip, cidr)) return true;
    }

    for (const { network, mask, kind } of blockedNetworks) {
      if (ip.kind() !== kind) continue;
      if (ip.match(network, mask)) return true;
    }
    return false;
  } catch {
    // If IP parsing fails, block it to be safe
    return true;
  }
}

/**
 * Check if a string is an IP address
 */
export function isIPAddress(hostname: string): boolean {
  const cleaned = normalizeIPAddress(hostname);

  try {
    ipaddr.parse(cleaned);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if hostname should be blocked based on patterns
 */
export function isHostnameBlocked(hostname: string): boolean {
  const normalizedHostname = stripTrailingDots(hostname.trim().toLowerCase());
  const blockedPatterns = [
    // Localhost variations
    "localhost",
    "*.localhost",

    // Common internal hostnames
    "internal",
    "*.internal",
    "intranet",
    "*.intranet",

    // Cloud metadata endpoints
    "metadata.google.internal",
    "169.254.169.254",
    "fd00:ec2::254",
    "[fd00:ec2::254]",

    // Docker/container networking
    "host.docker.internal",
    "gateway.docker.internal",
  ];

  for (const pattern of blockedPatterns) {
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(2);
      if (
        normalizedHostname === suffix ||
        normalizedHostname.endsWith(`.${suffix}`)
      ) {
        return true;
      }
    } else if (normalizedHostname === pattern) {
      return true;
    }
  }

  return false;
}

function ipMatchesCidr(
  ip: ReturnType<typeof ipaddr.parse>,
  cidr: string,
): boolean {
  // A malformed operator CIDR must not fail the whole check closed: that
  // would block every public address. Startup validation uses this parser.
  const parsed = parseBlockedCidr(cidr);
  if (!parsed || ip.kind() !== parsed.network.kind()) return false;
  return ip.match(parsed.network, parsed.prefix);
}

function normalizeIPAddress(ipString: string): string {
  return ipString
    .toLowerCase()
    .trim()
    .replace(/^\[|\]$/g, "");
}

function stripTrailingDots(hostname: string): string {
  let end = hostname.length;
  while (end > 0 && hostname.charCodeAt(end - 1) === 46) {
    end -= 1;
  }
  return end === hostname.length ? hostname : hostname.slice(0, end);
}
