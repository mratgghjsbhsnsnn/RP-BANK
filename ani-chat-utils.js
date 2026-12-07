// Pure helpers shared by Ani message handling and tests.
export const messageKey = message => `${message.guildId}:${message.channelId}:${message.author.id}`;
export const stripAniMention = (content, botId) => String(content || "")
  .replace(new RegExp(`<@!?${String(botId).replace(/[^0-9]/g, "")}>`, "g"), " ")
  .replace(/\s{2,}/g, " ").trim();
