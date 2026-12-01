export const MAX_CHAT_COMMANDS = 20;

export function splitChatCommands(text) {
  const lines = text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
  return lines.every(line => /^\/[a-z][a-z0-9_-]*(?:[ \t]+.*)?$/i.test(line))
    ? lines
    : [];
}
