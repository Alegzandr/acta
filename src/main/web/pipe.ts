/** Where Claude Code's MCP server reaches the app's browsers (ADR 0010, decision 2). */
import fs from "node:fs";
import net from "node:net";
import type { Server } from "../../core/browser/server.ts";
import { errorKind, log } from "../log.ts";

const isWindows = process.platform === "win32";

/** Null when it serves, else why not. "taken": another program holds the address. */
export async function listen(
  server: Server,
  address: string,
): Promise<{ close(): void; why: null | "taken" | "failed" }> {
  const listener = net.createServer((socket) => {
    server.serve(socket).catch((error) => log(`browser pipe: connection refused (${errorKind(error)})`));
  });
  const close = () => {
    listener.close();
    server.close();
  };
  try {
    if (!isWindows && fs.existsSync(address)) {
      if (await answers(address)) return { close, why: "taken" };
      // Left by an Acta that did not quit.
      fs.rmSync(address);
    }
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      // The user's own from the start: the socket is made during this call.
      const mask = isWindows ? 0 : process.umask(0o177);
      try {
        listener.listen(address, resolve);
      } finally {
        if (!isWindows) process.umask(mask);
      }
    });
    listener.on("error", (error) => log(`browser pipe: ${errorKind(error)}`));
    return { close, why: null };
  } catch (error) {
    log(`browser pipe: not opened (${errorKind(error)})`);
    return { close, why: (error as NodeJS.ErrnoException).code === "EADDRINUSE" ? "taken" : "failed" };
  }
}

const answers = (address: string) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect(address);
    const done = (does: boolean) => {
      socket.destroy();
      resolve(does);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
