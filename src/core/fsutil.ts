import fs from "node:fs";

/** 0700 on Unix; on Windows the profile's ACL is inherited. */
export function createPrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") fs.chmodSync(dir, 0o700);
}

export function makePrivate(file: string): void {
  if (process.platform !== "win32" && fs.existsSync(file)) fs.chmodSync(file, 0o600);
}

/** Fails when the file exists. Flushed to the disk before it returns. */
export function writeNewPrivateFile(file: string, text: string): void {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
