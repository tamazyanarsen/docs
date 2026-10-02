// Разовая конвертация сценариев Пульта (scenarios/*) в скиллы OpenCode.
// Запуск из корня репозитория: node opencode-kit/src/convert-pult-scenarios.mjs
// Перезаписывает config/skills/<id>/SKILL.md. После ручной правки скиллов не запускать.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const kitDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const scenariosDir = join(kitDir, '..', 'scenarios');
const skillsDir = join(kitDir, 'config', 'skills');

/** Правки текста промптов: из «запуска Пульта» в чат OpenCode. */
const REPLACEMENTS = [
  [/Пульт\s+автоматически сверяет числа и даты во всех версиях с этим списком и\s+подсвечивает\s+расхождения\./,
    'Перед ответом сверь сам: каждое число, дата и фамилия в версиях должны быть в\n`facts_used`. Нашёл лишнее — убери или вынеси в «Чего не хватило».'],
  [/\(часто это результат прошлого\s+запуска Пульта\)/, '(часто это результат прошлой сессии\nс агентом)'],
  [/по ролям запуска/, 'по тому, как руководитель подписал материалы'],
  [/указанные в запуске/g, 'указанные в запросе'],
  [/из запуска/g, 'из запроса'],
  [/в запуске/g, 'в запросе'],
  [/запуска или из материалов/g, 'запроса или из материалов'],
  [/`basis: "?inference"?`/g, 'вывод (`basis: "inference"`)'],
];

function fixText(text) {
  return text
    .replace(/[Ии]тог прошлого запуска/g, (m) => (m[0] === 'И' ? 'Итог' : 'итог') + ' прошлой сессии с агентом')
    .replace(/результат другого сценария/g, 'результат другой сессии')
    .replace(/из запуска/g, 'из запроса');
}

function sectionDoc(section, index) {
  const lines = [];
  const limits = [];
  if (section.minItems) limits.push(`не меньше ${section.minItems}`);
  if (section.maxItems) limits.push(`не больше ${section.maxItems}`);
  if (section.maxChars) limits.push(`до ${section.maxChars} знаков`);
  const kind = {
    list: 'список',
    table: 'таблица',
    text: 'связный текст',
    draft: section.withSubject ? 'черновик письма с темой' : 'черновик сообщения',
  }[section.kind];
  lines.push(`### ${index + 1}. ${section.title} (\`${section.id}\`)`);
  lines.push('');
  lines.push(`Вид: ${kind}${limits.length ? `, ${limits.join(', ')}` : ''}.${section.description ? ` ${fixText(section.description)}.` : ''}`.replace(/\.\./g, '.'));
  if (section.requireRefs) lines.push('Каждый пункт — с цитатой из источника. Вывод допустим только вместе с цитатой, на которой он основан.');
  if (section.kind === 'table') {
    lines.push('');
    lines.push('| Колонка | id | Правило |');
    lines.push('| --- | --- | --- |');
    for (const column of section.columns) {
      const rules = [];
      if (column.enum) rules.push(`одно из: ${column.enum.map((v) => `«${v}»`).join(', ')}`);
      if (column.nullable) rules.push('«—», если не указано явно');
      lines.push(`| ${column.title} | \`${column.id}\` | ${rules.join('; ') || ''} |`);
    }
    lines.push('| Основание | — | цитата с ключом источника или «🔸 вывод: …» |');
  }
  return lines.join('\n');
}

function inputsDoc(inputs) {
  return inputs
    .map((input) => {
      const mark = input.required ? ' **(обязательно)**' : '';
      const hint = input.hint ? ` — ${fixText(input.hint)}` : '';
      return `- ${input.label}${mark}${hint}`;
    })
    .join('\n');
}

function mcpDoc(mcp) {
  if (!mcp?.allow?.length) {
    return 'MCP в этом сценарии не нужен: работай только с материалами из сообщения и вложений.';
  }
  const tools = mcp.allow.map((t) => `\`${t}\``).join(', ');
  const broad = mcp.allowBroadSearch
    ? 'Широкий поиск (JQL по проекту, поиск по пространству) разрешён, если без него не собрать картину.'
    : 'Широкий поиск не делай: открывай только то, на что есть ссылки, и связанное с ним.';
  return `Нужные виды инструментов: ${tools} (имена у ваших MCP-серверов могут отличаться — бери аналоги для чтения). ${broad}`;
}

function convert(id) {
  const dir = join(scenariosDir, id);
  const spec = parse(readFileSync(join(dir, 'scenario.yaml'), 'utf8'));
  let prompt = readFileSync(join(dir, spec.prompt ?? 'prompt.md'), 'utf8').trim();
  for (const [from, to] of REPLACEMENTS) prompt = prompt.replace(from, to);
  prompt = prompt.replace(/^# Сценарий: .*\n+/, '');
  if (/Пульт|запуск/.test(prompt + spec.inputs.map((i) => fixText(i.hint ?? '')).join(' ') + spec.sections.map((s) => fixText(s.description ?? '')).join(' '))) console.warn(`[${id}] остались упоминания Пульта или запуска — поправьте руками`);

  const description = `${spec.title}: ${spec.tagline.replace(/\s+—\s+/, ' — ')}. Процесс «${spec.process}».`;
  const out = [
    '---',
    `name: ${spec.id}`,
    `description: ${JSON.stringify(description)}`,
    'metadata:',
    `  title: ${JSON.stringify(spec.title)}`,
    `  process: ${JSON.stringify(spec.process)}`,
    `  source: "Пульт, scenarios/${spec.id} v${spec.version}"`,
    '---',
    '',
    `# ${spec.title}`,
    '',
    `${spec.tagline}.`,
    '',
    '## Что нужно от руководителя',
    '',
    inputsDoc(spec.inputs),
    '',
    'Материалы приходят вложениями, текстом в сообщении или ссылками и ключами —',
    'их открываешь сам через MCP.',
    '',
    '## Источники в MCP',
    '',
    mcpDoc(spec.mcp),
    '',
    '## Задача',
    '',
    prompt,
    '',
    '## Структура ответа',
    '',
    'Разделы — в этом порядке и с этими заголовками. После них — «Чего не хватило» по общим',
    'правилам.',
    '',
    spec.sections.map(sectionDoc).join('\n\n'),
    '',
    '## Гарантии сценария',
    '',
    'Перед ответом проверь, что результат их соблюдает:',
    '',
    spec.guarantees.map((g) => `- ${g}.`.replace(/\.\.$/, '.')).join('\n'),
    '',
  ].join('\n');

  mkdirSync(join(skillsDir, spec.id), { recursive: true });
  writeFileSync(join(skillsDir, spec.id, 'SKILL.md'), out);
  return spec;
}

const ids = readdirSync(scenariosDir).filter((d) => !d.startsWith('_') && existsSync(join(scenariosDir, d, 'scenario.yaml')));
for (const id of ids) {
  const spec = convert(id);
  console.log(`${spec.id}: ${spec.title}`);
}
