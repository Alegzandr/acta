/** What the updater window says, already in the person's language. */
export interface UpdaterView {
  theme: "light" | "dark";
  language: string;
  /** What is under way, or what went wrong. */
  line: string;
  failed: boolean;
  /** 0 to 1; null while nothing can be measured. */
  done: number | null;
  percent: string;
}

export interface UpdaterBridge {
  onView(listener: (view: UpdaterView) => void): void;
}
