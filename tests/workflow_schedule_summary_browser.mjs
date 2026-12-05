import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const source = await readFile(new URL('../pwa/index.html', import.meta.url), 'utf8');
const start = source.indexOf('function workflowScheduleSummary(workflow)');
const end = source.indexOf('\nfunction workflowEditorLocalDate', start);
assert.ok(start >= 0 && end > start, 'workflow schedule summary must be present');
const summary = new Function('sectionStamp', `${source.slice(start, end)};return workflowScheduleSummary`)(value => `STAMP(${value})`);

assert.equal(summary({ trigger: { type: 'schedule', repeat: 'weekly' }, next_run_at: 'next', last_run_at: 'last' }), 'weekly schedule · Next STAMP(next) · Last STAMP(last)');
assert.equal(summary({ trigger: { type: 'schedule', repeat: 'once' }, next_run_at: null }), 'once schedule · No next run scheduled');
assert.equal(summary({ trigger: { type: 'manual' } }), 'Manual workflow');
assert.equal(summary({ trigger: { type: 'event' } }), 'Event-triggered workflow');
assert.ok(source.includes("sectionEscape(workflowScheduleSummary(workflow))"), 'schedule summary must render escaped in each workflow row');

console.log('Workflow schedule summary checks passed for recurring, consumed, manual, and event workflows.');
