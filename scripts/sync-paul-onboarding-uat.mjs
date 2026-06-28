#!/usr/bin/env node
/**
 * Sync Paul onboarding tasks → UAT activities (FEATURE → TASK → SUB_TASK).
 * Uses REST API (MCP activity write is disabled on hosted UAT).
 *
 * Run: cd nogira-mcp && node scripts/sync-paul-onboarding-uat.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TASKS_ROOT = join(__dirname, '..', '..', 'tasks');
const WORKSPACE_ID = '78695b1e-d4dd-446a-807b-6cd6ae527e28';
const API_BASE = 'https://uat.api.nogira.io/api';

const TYPE_IDS = {
  FEATURE: '200cc78e-4038-4a30-80ba-857fb65239c1',
  TASK: 'de299289-98ce-4594-a8d9-32d3d8f0cbb2',
  SUB_TASK: '8a1a49c8-f9f2-4162-aa8a-2f06d84493dd',
};

const FEATURES = [
  {
    key: 'FEATURE-1',
    folder: 'feature-01-training',
    summary: 'FEATURE-1 — Training',
    description: buildFeatureDescription(
      'Training',
      'Learn how to use development tools, processes, Jira, QA practices, and NoGira (hands-on).',
      'Paul builds foundational skills before publishing documentation.',
      'Complete tasks in order where possible. Finish all subtasks before marking a parent task done.',
    ),
  },
  {
    key: 'FEATURE-2',
    folder: 'feature-02-documentation',
    summary: 'FEATURE-2 — Documentation',
    description: buildFeatureDescription(
      'Documentation',
      'Document how to use NoGira — standards, templates, validation, and published guides.',
      'Training tasks produce notes and screenshots; this feature turns them into beginner-ready guides.',
      'Complete TASK-1.1 standards early. Complete TASK-2.x after matching FEATURE-1 hands-on tasks.',
    ),
  },
];

function buildFeatureDescription(title, goal, context, notes) {
  return [
    '## Description',
    '',
    `**${title}** — part of NGF-0XX Human Tester Onboarding, Training & Documentation Program.`,
    '**Assignee:** Paul Lucas',
    '',
    '## Goal',
    '',
    goal,
    '',
    '## Context',
    '',
    context,
    '',
    '## Notes',
    '',
    notes,
  ].join('\n');
}

function parseSection(md, heading) {
  const re = new RegExp(`## ${heading}\\n\\n([\\s\\S]*?)(?=\\n## |$)`);
  const m = md.match(re);
  return m ? m[1].trim() : '';
}

function parseTitle(md) {
  const m = md.match(/^# (.+)$/m);
  return m ? m[1].trim() : 'Untitled';
}

function parseId(md) {
  const m = md.match(/\| \*\*ID\*\* \| ([^|]+) \|/);
  return m ? m[1].trim() : null;
}

function buildActivityDescription(md) {
  const sections = [
    'Description',
    'Goal',
    'Context',
    'Estimated Effort',
    'Action Points',
    'Deliverables',
    'Learning Resources',
    'Acceptance Criteria',
  ];
  const parts = ['**Program:** NGF-0XX — Human Tester Onboarding, Training & Documentation Program', '**Assignee:** Paul Lucas', ''];
  for (const s of sections) {
    const body = parseSection(md, s);
    if (body) parts.push(`## ${s}`, '', body, '');
  }
  return parts.join('\n').trim();
}

function listTaskDirs(featureFolder) {
  const base = join(TASKS_ROOT, featureFolder);
  return readdirSync(base)
    .filter((name) => name.startsWith('TASK-') && statSync(join(base, name)).isDirectory())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function getPat() {
  const mcpJson = JSON.parse(readFileSync(`${homedir()}/.cursor/mcp.json`, 'utf8'));
  return mcpJson.mcpServers['nogira-uat'].headers.Authorization.replace(/^Bearer\s+/i, '');
}

async function api(method, path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${getPat()}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(json)}`);
  }
  return json;
}

async function findBySummary(summary) {
  const data = await api(
    'GET',
    `/activities/query?workspaceId=${WORKSPACE_ID}&q=${encodeURIComponent(summary)}&pageSize=20`,
  );
  return (data.items ?? []).find((item) => item.summary === summary) ?? null;
}

async function upsertRootFeature({ summary, description }) {
  const existing = await findBySummary(summary);
  if (existing) {
    await api('PATCH', `/activities/${existing.id}`, { description });
    console.log('exists', summary, existing.id, existing.key);
    return existing.id;
  }
  const created = await api('POST', '/activities', {
    workspaceId: WORKSPACE_ID,
    activityTypeId: TYPE_IDS.FEATURE,
    summary,
    description,
  });
  const activity = created.activity ?? created;
  console.log('created', summary, activity.id, activity.key);
  return activity.id;
}

async function upsertChild({ parentId, summary, description, activityTypeId, typeKey }) {
  const existing = await findBySummary(summary);
  if (existing) {
    await api('PATCH', `/activities/${existing.id}`, { description });
    console.log('exists', summary, existing.id, existing.key);
    return existing.id;
  }
  const created = await api('POST', `/activities/${parentId}/children`, {
    summary,
    activityTypeId,
  });
  const activity = created.id ? created : created.activity;
  const id = activity.id ?? created.id;
  await api('PATCH', `/activities/${id}`, { description });
  console.log('created', summary, id, activity.key ?? typeKey);
  return id;
}

async function main() {
  const ids = {};

  for (const feature of FEATURES) {
    ids[feature.key] = await upsertRootFeature({
      summary: feature.summary,
      description: feature.description,
    });

    for (const taskDir of listTaskDirs(feature.folder)) {
      const taskPath = join(TASKS_ROOT, feature.folder, taskDir, 'TASK.md');
      const taskMd = readFileSync(taskPath, 'utf8');
      const taskId = parseId(taskMd) ?? taskDir;
      const title = parseTitle(taskMd);
      const summary = `${taskId} — ${title}`;
      const description = buildActivityDescription(taskMd);

      ids[`${feature.key}/${taskId}`] = await upsertChild({
        parentId: ids[feature.key],
        summary,
        description,
        activityTypeId: TYPE_IDS.TASK,
        typeKey: 'TASK',
      });

      const taskFolderPath = join(TASKS_ROOT, feature.folder, taskDir);
      const subFiles = readdirSync(taskFolderPath)
        .filter((f) => f.startsWith('SUBTASK-') && f.endsWith('.md'))
        .sort();

      for (const subFile of subFiles) {
        const subMd = readFileSync(join(taskFolderPath, subFile), 'utf8');
        const subId = parseId(subMd) ?? subFile.replace('.md', '');
        const subTitle = parseTitle(subMd);
        const subSummary = `${subId} — ${subTitle}`;
        const subDescription = buildActivityDescription(subMd);

        ids[`${feature.key}/${taskId}/${subId}`] = await upsertChild({
          parentId: ids[`${feature.key}/${taskId}`],
          summary: subSummary,
          description: subDescription,
          activityTypeId: TYPE_IDS.SUB_TASK,
          typeKey: 'SUB_TASK',
        });
      }
    }
  }

  console.log(
    'done',
    JSON.stringify({
      workspaceUrl: `https://uat.nogira.io/workspaces/${WORKSPACE_ID}/activities`,
      activityCount: Object.keys(ids).length,
      featureIds: { 'FEATURE-1': ids['FEATURE-1'], 'FEATURE-2': ids['FEATURE-2'] },
    }),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
