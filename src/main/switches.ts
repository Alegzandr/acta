/**
 * What the installed app does not take from its command line. Chromium reads
 * switches that open the page to other programs or write what it does to a
 * file: with a debugging port, an agent that has a shell could start Acta,
 * wait for the vault to be open, then press "Allow" itself. Not a wall against
 * the user's own programs, which can do more (ADR 0018, 8), and not every
 * switch: Chromium reads some, as `trace-startup`, before any code of Acta runs.
 */
export const REFUSED = [
  // The page, driven from outside.
  ...["remote-debugging-port", "remote-debugging-pipe", "remote-debugging-address", "remote-allow-origins"],
  ...["load-extension", "auto-open-devtools-for-tabs"],
  // What it asks the network for, and what it says, in a file.
  ...["log-net-log", "net-log-capture-mode", "ssl-key-log-file", "enable-logging", "log-file"],
  // The rules it keeps.
  ...["disable-web-security", "ignore-certificate-errors", "ignore-certificate-errors-spki-list"],
  ...["allow-running-insecure-content", "host-rules", "host-resolver-rules"],
];

/** Before the app is ready: Chromium reads them after that. */
export function dropSwitches(line: { removeSwitch(name: string): void }): void {
  for (const name of REFUSED) line.removeSwitch(name);
}
