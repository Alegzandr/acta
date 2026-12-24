/** Age of a note, in days, before the inbox needs attention. */
export const INBOX_DAYS = 7;

/** `inboxOldestDays`: the age in days of the oldest open note, null without any. */
export const inboxNeedsAttention = ({ inboxOldestDays }: { inboxOldestDays: number | null }) =>
  inboxOldestDays !== null && inboxOldestDays >= INBOX_DAYS;
