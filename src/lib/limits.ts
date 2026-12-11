/** Shared input limits, enforced on the server (and mirrored in the UI). */
export const LIMITS = {
  messageChars: 4000,
  titleChars: 120,
  artifactChars: 60000,
  historyMessages: 20,
  /** Max user messages per rolling minute, per user. */
  messagesPerMinute: 8,
} as const;
