const SHOW = { win32: "folders.show.w", darwin: "folders.show.m" } as const;

/** "Show in Explorer", as each system names it. */
export const showKey = (platform: string) => SHOW[platform as keyof typeof SHOW] ?? "folders.show.l";
