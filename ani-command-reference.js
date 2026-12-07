// Build a user-safe, up-to-date command reference from Discord slash-command JSON.
import { splitChunks } from "./ani-knowledge.js";

const PUBLIC_ROOT_COMMANDS = new Set([
  "createcurrency", "mycurrency", "rate", "market", "convert", "events", "situation",
  "economy", "treasury", "union", "trade", "coop", "commerce", "contract", "region",
  "terms", "dealterms", "gold", "help",
]);
const HIDDEN_SUBCOMMANDS = new Set([
  "admin", "review", "sendall", "pending", "resend", "remove", "reset", "purge",
]);

const clean = value => String(value || "").replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 180);

function renderOptions(options = []) {
  const lines = [];
  for (const option of options) {
    if (option.type === 1 || option.type === 2) continue;
    const req = option.required ? "จำเป็น" : "ไม่บังคับ";
    const choices = Array.isArray(option.choices) && option.choices.length
      ? ` ตัวเลือก: ${option.choices.slice(0, 12).map(choice => clean(choice.name)).join(" / ")}`
      : "";
    lines.push(`- ${option.name} (${req}) — ${clean(option.description)}${choices}`);
  }
  return lines;
}

export function buildCommandReference(commandDefinitions = []) {
  const chunks = [];
  const docs = [];
  for (const command of commandDefinitions) {
    if (!command || !PUBLIC_ROOT_COMMANDS.has(command.name)) continue;
    if (command.default_member_permissions != null) continue;
    const commandTitle = `/${command.name}`;
    const sections = [`# ${commandTitle}\n${clean(command.description)}`];
    const walk = (options = [], parent = commandTitle) => {
      for (const option of options) {
        if (option.type === 2) {
          if (HIDDEN_SUBCOMMANDS.has(option.name)) continue;
          walk(option.options || [], `${parent} ${option.name}`);
          continue;
        }
        if (option.type === 1) {
          if (HIDDEN_SUBCOMMANDS.has(option.name)) continue;
          const title = `${parent} ${option.name}`;
          const details = renderOptions(option.options || []);
          sections.push(`## ${title}\n${clean(option.description)}${details.length ? `\n${details.join("\n")}` : ""}`);
          continue;
        }
      }
    };
    walk(command.options || []);
    const body = sections.join("\n\n");
    docs.push(body);
  }
  if (docs.length) chunks.push(...splitChunks(docs.join("\n\n"), "รายการคำสั่ง AWB ที่เปิดให้ผู้ใช้งาน"));
  return chunks;
}
