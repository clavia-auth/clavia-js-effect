// An example (examples/app or examples/api), started as its own process, as it would run.

import { type ChildProcess, spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";

export interface Example {
  readonly url: string;
  readonly process: ChildProcess;
}

/** A port nothing listens on. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

/** `node <script>` (TypeScript run as it is), ready once it says it listens. */
export function startExample(env: Record<string, string>, port: number, script: string): Promise<Example> {
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, ...env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`The example did not start:\n${output}`));
    }, 20_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes("is listening on")) {
        clearTimeout(timer);
        resolve({ url: `http://localhost:${String(port)}`, process: child });
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`The example exited (${String(code)}):\n${output}`));
    });
  });
}
