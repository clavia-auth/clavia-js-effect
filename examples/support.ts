// What both examples share: Node.js's HTTP server in front of a Fetch API handler, and, for Clavia's end-to-end
// stack only, a way to reach the issuer's names wherever the stack is published.

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

/** Serves `handler` on `port`: Node.js's request as a Fetch API `Request`, the `Response` written back. */
export function serve(handler: (request: Request) => Promise<Response>, port: number, said: string): void {
  createServer((incoming, outgoing) => {
    void answer(handler, incoming, outgoing);
  }).listen(port, () => {
    console.log(`${said} is listening on port ${String(port)}.`);
  });
}

async function answer(
  handler: (request: Request) => Promise<Response>,
  incoming: IncomingMessage,
  outgoing: ServerResponse,
): Promise<void> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      headers.append(name, one);
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) {
    chunks.push(chunk as Buffer);
  }
  const method = incoming.method ?? "GET";
  const request = new Request(new URL(incoming.url ?? "/", `http://${incoming.headers.host ?? "localhost"}`), {
    method,
    headers,
    ...(method === "GET" || method === "HEAD" ? {} : { body: Buffer.concat(chunks) }),
  });
  let response: Response;
  try {
    response = await handler(request);
  } catch (error) {
    console.error(error);
    response = new Response("Something went wrong.", { status: 500 });
  }
  const written: Record<string, string | string[]> = {};
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") {
      written[name] = value;
    }
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) {
    written["set-cookie"] = cookies;
  }
  outgoing.writeHead(response.status, written);
  outgoing.end(Buffer.from(await response.arrayBuffer()));
}

/** A setting, required. */
export function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set: see the example's README.md.`);
  }

  return value;
}

/** A setting, or `undefined`. */
export function optional(name: string): string | undefined {
  const value = process.env[name];

  return value === undefined || value === "" ? undefined : value;
}

/**
 * For Clavia's end-to-end stack only: the issuer's names reached at `CLAVIA_EXAMPLE_CONNECT_TO` (`address:port`),
 * trusting the stack's own CA (`CLAVIA_EXAMPLE_CA`). Unset, the global `fetch`.
 */
export async function issuerFetch(): Promise<typeof fetch | undefined> {
  const connectTo = optional("CLAVIA_EXAMPLE_CONNECT_TO");
  if (connectTo === undefined) {
    return undefined;
  }
  const { Agent, buildConnector, fetch: undiciFetch } = await import("undici");
  const [address = "127.0.0.1", connectPort = "443"] = connectTo.split(":");
  const connect = buildConnector({ ca: readFileSync(env("CLAVIA_EXAMPLE_CA"), "utf8") });
  const dispatcher = new Agent({
    connect: (options, callback) => {
      connect({ ...options, hostname: address, port: connectPort, servername: options.hostname }, callback);
    },
  });

  return async (input, init) => {
    const request = new Request(input, init);
    const response = await undiciFetch(request.url, {
      method: request.method,
      headers: [...request.headers],
      body: request.body === null ? null : await request.arrayBuffer(),
      redirect: request.redirect,
      signal: request.signal,
      dispatcher,
    });

    return new Response(response.body as BodyInit | null, {
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers],
    });
  };
}
