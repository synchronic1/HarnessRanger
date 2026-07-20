/**
 * Permission Context — deny/allow, role checks, resource restrictions
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { PermissionContext } from '../src/permission-context.js';

describe('PermissionContext', () => {
  let ctx;

  before(() => {
    ctx = new PermissionContext({
      deniedTools: ['dangerous-tool', 'admin-only'],
      restrictedResources: [['file-write', ['/tmp', '/home']]],
    });
  });

  after(() => {
    ctx.deniedTools.clear();
    ctx.restrictedResources.clear();
    ctx.checkCount = 0;
  });

  describe('constructor', () => {
    it('should create instance with default config', () => {
      const pc = new PermissionContext();
      assert.ok(pc.deniedTools instanceof Set);
      assert.ok(pc.restrictedResources instanceof Map);
      assert.strictEqual(pc.checkCount, 0);
      assert.strictEqual(pc.runtime, null);
    });

    it('should initialize deniedTools from config', () => {
      const pc = new PermissionContext({ deniedTools: ['rm', 'sudo'] });
      assert.ok(pc.deniedTools.has('rm'));
      assert.ok(pc.deniedTools.has('sudo'));
    });

    it('should initialize restrictedResources from config', () => {
      const pc = new PermissionContext({
        restrictedResources: [['read', ['/data']]],
      });
      assert.ok(pc.restrictedResources.has('read'));
      assert.deepStrictEqual(pc.restrictedResources.get('read'), ['/data']);
    });

    it('should handle null config', () => {
      const pc = new PermissionContext(null);
      assert.ok(pc.deniedTools instanceof Set);
    });

    it('should handle undefined config', () => {
      const pc = new PermissionContext(undefined);
      assert.ok(pc.deniedTools instanceof Set);
    });
  });

  describe('canExecute', () => {
    const user = { id: 'user-1', roles: ['user'] };
    const admin = { id: 'admin-1', roles: ['admin'] };

    it('should deny when user is missing', () => {
      const result = ctx.canExecute('any-tool', null);
      assert.strictEqual(result.allowed, false);
      assert.ok(result.reason.includes('User context'));
    });

    it('should deny when user has no id', () => {
      const result = ctx.canExecute('any-tool', {});
      assert.strictEqual(result.allowed, false);
      assert.ok(result.reason.includes('User context'));
    });

    it('should deny tools in deny list', () => {
      const result = ctx.canExecute('dangerous-tool', user);
      assert.strictEqual(result.allowed, false);
      assert.ok(result.reason.includes('denied'));
    });

    it('should deny tools with denied prefix', () => {
      const result = ctx.canExecute('admin-only:delete', user);
      assert.strictEqual(result.allowed, false);
      assert.ok(result.reason.includes('denied'));
    });

    it('should allow tools not in deny list for regular users', () => {
      const result = ctx.canExecute('safe-tool', user);
      assert.strictEqual(result.allowed, true);
    });

    it('should allow all tools for admin users', () => {
      const result = ctx.canExecute('dangerous-tool', admin);
      assert.strictEqual(result.allowed, true);
    });

    it('should deny when resource is restricted', () => {
      const result = ctx.canExecute('file-write', user, '/etc/passwd');
      assert.strictEqual(result.allowed, false);
      assert.ok(result.reason.includes('restricted'));
    });

    it('should allow when resource is in allowed list', () => {
      const result = ctx.canExecute('file-write', user, '/tmp/test.txt');
      assert.strictEqual(result.allowed, true);
    });

    it('should allow when no resource restriction exists', () => {
      const result = ctx.canExecute('unrestricted-tool', user, '/any/path');
      assert.strictEqual(result.allowed, true);
    });

    it('should allow when resource is null and no restriction', () => {
      const result = ctx.canExecute('safe-tool', user, null);
      assert.strictEqual(result.allowed, true);
    });

    it('should increment checkCount', () => {
      const before = ctx.checkCount;
      ctx.canExecute('count-test', user);
      assert.strictEqual(ctx.checkCount, before + 1);
    });

    it('should respect explicit tool permissions', () => {
      const pc = new PermissionContext();
      const userWithPerms = {
        id: 'user-2',
        roles: [],
        permissions: { 'special-tool': { execute: true } },
      };
      const result = pc.canExecute('special-tool', userWithPerms);
      assert.strictEqual(result.allowed, true);
    });
  });

  describe('denyTool / allowTool', () => {
    it('should add tool to deny list', () => {
      const pc = new PermissionContext();
      pc.denyTool('new-dangerous');
      assert.ok(pc.deniedTools.has('new-dangerous'));
    });

    it('should remove tool from deny list', () => {
      const pc = new PermissionContext({ deniedTools: ['temp-block'] });
      pc.allowTool('temp-block');
      assert.strictEqual(pc.deniedTools.has('temp-block'), false);
    });

    it('should allowTool on non-existent tool not throw', () => {
      const pc = new PermissionContext();
      pc.allowTool('never-denied');
      assert.ok(true, 'allowTool on non-existent tool did not throw');
    });
  });

  describe('restrictResource', () => {
    it('should set restricted resources for a tool', () => {
      const pc = new PermissionContext();
      pc.restrictResource('delete', ['/trash']);
      assert.ok(pc.restrictedResources.has('delete'));
      assert.deepStrictEqual(pc.restrictedResources.get('delete'), ['/trash']);
    });

    it('should overwrite existing restrictions', () => {
      const pc = new PermissionContext();
      pc.restrictResource('write', ['/old']);
      pc.restrictResource('write', ['/new']);
      assert.deepStrictEqual(pc.restrictedResources.get('write'), ['/new']);
    });
  });

  describe('getDeniedTools', () => {
    it('should return array of denied tool names', () => {
      const denied = ctx.getDeniedTools();
      assert.ok(Array.isArray(denied));
      assert.ok(denied.includes('dangerous-tool'));
      assert.ok(denied.includes('admin-only'));
    });

    it('should return empty array when no tools denied', () => {
      const pc = new PermissionContext();
      assert.deepStrictEqual(pc.getDeniedTools(), []);
    });
  });

  describe('getCheckCount / resetMetrics', () => {
    it('should return check count', () => {
      const pc = new PermissionContext();
      assert.strictEqual(pc.getCheckCount(), 0);
    });

    it('should reset check count to zero', () => {
      const pc = new PermissionContext();
      pc.canExecute('test', { id: 'u1' });
      assert.ok(pc.getCheckCount() > 0);
      pc.resetMetrics();
      assert.strictEqual(pc.getCheckCount(), 0);
    });
  });

  describe('setRuntime', () => {
    it('should set runtime reference', () => {
      const pc = new PermissionContext();
      const runtime = { name: 'test' };
      pc.setRuntime(runtime);
      assert.strictEqual(pc.runtime, runtime);
    });
  });

  describe('userHasPermission', () => {
    it('should return false for null user', () => {
      const pc = new PermissionContext();
      assert.strictEqual(pc.userHasPermission(null, 'tool'), false);
    });

    it('should return false for user without id', () => {
      const pc = new PermissionContext();
      assert.strictEqual(pc.userHasPermission({}, 'tool'), false);
    });

    it('should return true for admin users', () => {
      const pc = new PermissionContext();
      assert.strictEqual(pc.userHasPermission({ id: 'a', roles: ['admin'] }, 'any'), true);
    });

    it('should return true for users with explicit permission', () => {
      const pc = new PermissionContext();
      const user = { id: 'u1', permissions: { 'my-tool': { execute: true } } };
      assert.strictEqual(pc.userHasPermission(user, 'my-tool'), true);
    });

    it('should return true for authenticated users by default', () => {
      const pc = new PermissionContext();
      assert.strictEqual(pc.userHasPermission({ id: 'u1' }, 'any-tool'), true);
    });
  });

  describe('isResourceRestricted', () => {
    it('should return false when no restrictions exist', () => {
      const pc = new PermissionContext();
      assert.strictEqual(pc.isResourceRestricted('/any', 'tool'), false);
    });

    it('should return true when resource not in allowed list', () => {
      const pc = new PermissionContext();
      pc.restrictResource('read', ['/allowed']);
      assert.strictEqual(pc.isResourceRestricted('/forbidden', 'read'), true);
    });

    it('should return false when resource is in allowed list', () => {
      const pc = new PermissionContext();
      pc.restrictResource('read', ['/allowed']);
      assert.strictEqual(pc.isResourceRestricted('/allowed', 'read'), false);
    });
  });
});
