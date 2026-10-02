// Сборка агентов и команд из src/base.md и src/agents.json в config/.
// Запуск: node build.mjs (из папки opencode-kit). Зависимостей нет.
// Скиллы (config/skills) не трогает — их правят руками.
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const base = readFileSync(join(root, 'src', 'base.md'), 'utf8').trim();
const spec = JSON.parse(readFileSync(join(root, 'src', 'agents.json'), 'utf8'));
const config = join(root, 'config');

function skillTitle(id) {
  const file = join(config, 'skills', id, 'SKILL.md');
  if (!existsSync(file)) throw new Error(`Нет скилла ${id}: ${file}`);
  const match = readFileSync(file, 'utf8').match(/^\s+title:\s*"?(.+?)"?\s*$/m);
  return match ? match[1] : id;
}

const yamlKey = (key) => (/^[a-z][a-z0-9_-]*$/i.test(key) ? key : JSON.stringify(key));

function permissionYaml(agent) {
  const lines = ['permission:'];
  lines.push('  edit: deny', '  bash: deny', '  task: deny', '  webfetch: ask');
  lines.push('  skill:', '    "*": deny');
  for (const id of agent.skills) lines.push(`    ${yamlKey(id)}: allow`);
  lines.push('  # Режим «только чтение» для MCP: инструменты записи запрещены по имени.');
  for (const pattern of spec.readOnlyDeny) lines.push(`  ${JSON.stringify(pattern)}: deny`);
  return lines.join('\n');
}

function agentFile(agent) {
  const skills = agent.skills.map((id) => `- \`${id}\` — ${skillTitle(id)}`).join('\n');
  const commands = spec.commands
    .filter((c) => c.agent === agent.id)
    .map((c) => `\`/${c.name}\``)
    .join(', ');
  return [
    '---',
    `description: ${JSON.stringify(`${agent.title}. ${agent.description}`)}`,
    'mode: primary',
    ...(agent.model ?? spec.model ? [`model: ${agent.model ?? spec.model}`] : []),
    `temperature: ${spec.temperature}`,
    `color: ${JSON.stringify(agent.color)}`,
    permissionYaml(agent),
    '---',
    '',
    `# ${agent.title}`,
    '',
    base,
    '',
    '## Твои сценарии',
    '',
    skills,
    '',
    `Руководитель может запустить сценарий командой: ${commands}. Если просят то,`,
    'что относится к сценарию другого агента, скажи, какого агента выбрать.',
    ...(agent.extra ? ['', agent.extra] : []),
    '',
  ].join('\n');
}

function commandFile(command) {
  const title = skillTitle(command.skill);
  return [
    '---',
    `description: ${JSON.stringify(`${title} — ${command.hint}`)}`,
    `agent: ${command.agent}`,
    '---',
    '',
    `Сценарий «${title}»: загрузи скилл \`${command.skill}\` и работай по нему.`,
    '',
    'Материалы и указания руководителя:',
    '',
    '$ARGUMENTS',
    '',
  ].join('\n');
}

for (const dir of ['agents', 'commands']) {
  rmSync(join(config, dir), { recursive: true, force: true });
  mkdirSync(join(config, dir), { recursive: true });
}
for (const agent of spec.agents) {
  writeFileSync(join(config, 'agents', `${agent.id}.md`), agentFile(agent));
  console.log(`агент ${agent.id}: ${agent.skills.length} скиллов`);
}
for (const command of spec.commands) {
  writeFileSync(join(config, 'commands', `${command.name}.md`), commandFile(command));
}
console.log(`команд: ${spec.commands.length}`);
