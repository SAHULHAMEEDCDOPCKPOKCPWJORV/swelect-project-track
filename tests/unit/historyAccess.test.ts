import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEditModule, canView, levelOf } from '../../src/lib/access';

test('Activity History: plan@ uses it, admin@ reads it, user@ never', () => {
  const plan = { email: 'plan@swelectes.com', department: 'PLAN', role: 'Admin', canEdit: true } as never;
  const admin = { email: 'admin@swelectes.com', department: 'PLAN', role: 'Viewer', canEdit: false } as never;
  const user = { email: 'user@swelectes.com', department: 'PLAN', role: 'Admin', canEdit: true } as never;
  assert.equal(levelOf(plan, 'audit'), 'edit');
  assert.equal(levelOf(admin, 'audit'), 'view');
  assert.equal(canView(admin, 'audit'), true);
  assert.equal(canEditModule(admin, 'audit'), false);
  assert.equal(levelOf(user, 'audit'), 'none');
});
