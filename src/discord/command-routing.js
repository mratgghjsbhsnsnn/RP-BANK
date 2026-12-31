/**
 * Helpers for validating Discord slash-command routes without importing discord.js.
 * Discord API command option type 1 = SUB_COMMAND, 2 = SUB_COMMAND_GROUP.
 */
export function isRegisteredSubcommand(definition, { group = null, subcommand = null } = {}) {
  const options = Array.isArray(definition?.options) ? definition.options : [];
  const subcommands = options.filter(option => option?.type === 1);
  const groups = options.filter(option => option?.type === 2);

  // Commands without subcommands (ordinary string/user/channel options) are valid at root.
  if (subcommands.length === 0 && groups.length === 0) return !group && !subcommand;

  if (group) {
    const groupDefinition = groups.find(option => option.name === group);
    if (!groupDefinition || !subcommand) return false;
    return (groupDefinition.options || []).some(option => option?.type === 1 && option.name === subcommand);
  }

  if (groups.length > 0 && subcommands.length === 0) return false;
  if (!subcommand) return false;
  return subcommands.some(option => option.name === subcommand);
}

/** Returns `unhandled`, `handled`, or `missing-response` for a module result. */
export function commandHandlerOutcome(handlerResult, responseIssued) {
  if (handlerResult === false) return "unhandled";
  return responseIssued ? "handled" : "missing-response";
}

/** Find registered slash commands that have no route in the supplied route-name set. */
export function findUnroutedCommands(commandNames, routedNames) {
  const routed = routedNames instanceof Set ? routedNames : new Set(routedNames || []);
  return [...new Set(commandNames || [])].filter(name => name && !routed.has(name)).sort();
}
