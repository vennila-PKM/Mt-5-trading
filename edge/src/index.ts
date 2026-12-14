/**
 * Cloudflare Worker in front of the gateway: a fixed https://…workers.dev address (and wss:// for the
 * live stream) without a domain or open ports. Every request is passed unchanged, Authorization header
 * included, to the GATEWAY binding: a Workers VPC service that reaches 127.0.0.1:8000 on the gateway PC
 * through a Cloudflare Tunnel. The gateway still checks the access token on every request.
 */

/** The part of a Workers VPC service binding used here. */
export interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  GATEWAY: Fetcher;
}

/** Workers VPC routes by the service's configured host and port; the URL only carries path and query. */
const ORIGIN = 'http://127.0.0.1:8000';

export async function forward(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, ORIGIN);
  try {
    // Passing the original request keeps the method, headers (including Upgrade for WebSockets) and body stream.
    return await env.GATEWAY.fetch(new Request(target, request));
  } catch {
    return Response.json(
      { error: 'gateway_unreachable', message: 'The gateway PC or its tunnel is not connected.' },
      { status: 502 },
    );
  }
}

export default { fetch: forward };
