import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FORBIDDEN_FLAVORS,
  SUPPORTED_FLAVORS,
  assertSafeConversationId,
  assertSafeFlavor,
  resolveArtifactPath,
} from '../core/paths.mjs';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  RESERVED_PORTS,
  assertBindAllowed,
} from '../server/app.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const FORBIDDEN_REPO_ENTRIES = new Set([
  'node_modules',
  'SKILL.md',
  'AGENTS.md',
  'GEMINI.md',
  'rules',
  'agents',
  'hooks.json',
  'mcp_config.json',
]);

function walkRepo(dir, results = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'graphify-out') continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(REPO_ROOT, fullPath);
    results.push({
      name: entry.name,
      relPath,
      fullPath,
      isDir: entry.isDirectory(),
      isFile: entry.isFile(),
    });
    if (entry.isDirectory()) {
      walkRepo(fullPath, results);
    }
  }
  return results;
}

describe('D1 & D2 repository hygiene, zero LLM tokens, and Windows 11 file encodings', () => {
  it('has zero node_modules and zero forbidden LLM/agent instruction files', () => {
    const entries = walkRepo(REPO_ROOT);
    const violations = entries
      .filter((e) => FORBIDDEN_REPO_ENTRIES.has(e.name))
      .map((e) => e.relPath);
    assert.deepEqual(violations, []);
  });

  it('has zero references to GEMINI_API_KEY / GOOGLE_API_KEY and zero dynamic innerHTML in web/', () => {
    const entries = walkRepo(REPO_ROOT).filter((e) => e.isFile);
    const codeExts = new Set(['.mjs', '.js', '.html', '.css', '.json', '.ps1', '.bat', '.pyw']);
    const apiKeyMatches = [];
    const unsafeDomMatches = [];

    for (const entry of entries) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!codeExts.has(ext)) continue;
      if (entry.relPath.startsWith(`test${path.sep}`)) continue;

      const text = fs.readFileSync(entry.fullPath, 'utf8');
      if (/GEMINI_API_KEY|GOOGLE_API_KEY/.test(text)) {
        apiKeyMatches.push(entry.relPath);
      }
      if (entry.relPath.startsWith(`web${path.sep}`)) {
        if (/\.(innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write/.test(text)) {
          unsafeDomMatches.push(entry.relPath);
        }
      }
    }

    assert.deepEqual(apiKeyMatches, []);
    assert.deepEqual(unsafeDomMatches, []);
  });

  it('enforces 100% ASCII in all .ps1 files and UTF-8 without BOM in all .json/.mjs/.html/.css/.js files', () => {
    const entries = walkRepo(REPO_ROOT).filter((e) => e.isFile);
    const ps1Files = entries.filter((e) => path.extname(e.name).toLowerCase() === '.ps1');
    assert.ok(ps1Files.length >= 1, 'Expected at least one .ps1 file in launcher/');

    for (const ps1 of ps1Files) {
      const buf = fs.readFileSync(ps1.fullPath);
      for (let i = 0; i < buf.length; i++) {
        assert.ok(
          buf[i] <= 0x7f,
          `${ps1.relPath} contains non-ASCII byte 0x${buf[i].toString(16)} at offset ${i}`,
        );
      }
    }

    const utf8NoBomExts = new Set(['.json', '.mjs', '.html', '.css', '.js']);
    const checked = entries.filter((e) => utf8NoBomExts.has(path.extname(e.name).toLowerCase()));
    assert.ok(checked.length >= 10, 'Expected core, server, web, and test source files');

    for (const file of checked) {
      const buf = fs.readFileSync(file.fullPath);
      const hasBom =
        buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
      assert.equal(hasBom, false, `${file.relPath} must not have a UTF-8 BOM`);
    }
  });
});

describe('D2 loopback & reserved-port collision guard (exit code 2 before listen)', () => {
  it('enforces default loopback constants and assertBindAllowed rules', () => {
    assert.equal(DEFAULT_HOST, '127.0.0.1');
    assert.equal(DEFAULT_PORT, 9751);
    assert.equal(RESERVED_PORTS.has(9749), true);
    assert.equal(RESERVED_PORTS.has(9750), true);

    assert.throws(() => assertBindAllowed('0.0.0.0', 9751), (err) => err.exitCode === 2);
    assert.throws(() => assertBindAllowed('::', 9751), (err) => err.exitCode === 2);
    assert.throws(() => assertBindAllowed('localhost', 9751), (err) => err.exitCode === 2);
    assert.throws(() => assertBindAllowed('127.0.0.1', 9749), (err) => err.exitCode === 2);
    assert.throws(() => assertBindAllowed('127.0.0.1', 9750), (err) => err.exitCode === 2);
    assert.throws(() => assertBindAllowed('127.0.0.1', 65536), (err) => err.exitCode === 2);
    assert.doesNotThrow(() => assertBindAllowed('127.0.0.1', 0));
    assert.doesNotThrow(() => assertBindAllowed('127.0.0.1', 9751));
  });

  it('exits server/app.mjs CLI with code 2 for --host 0.0.0.0, --port 9749, --port 9750, and --port 0', () => {
    const serverEntry = path.join(REPO_ROOT, 'server', 'app.mjs');
    const cases = [
      ['--host', '0.0.0.0', '--port', '9751'],
      ['--host', '::', '--port', '9751'],
      ['--host', 'localhost', '--port', '9751'],
      ['--port', '9749'],
      ['--port', '9750'],
      ['--port', '0'],
    ];

    for (const args of cases) {
      const res = spawnSync(process.execPath, [serverEntry, ...args], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
      });
      assert.equal(
        res.status,
        2,
        `Expected exit code 2 for server/app.mjs ${args.join(' ')}, got ${res.status} (stderr=${res.stderr})`,
      );
    }
  });

  it('exits launcher/agy-ctl.mjs with code 2 for reserved ports 9749 and 9750', () => {
    const ctlEntry = path.join(REPO_ROOT, 'launcher', 'agy-ctl.mjs');
    const cases = [
      ['start', '--port', '9749', '--no-browser'],
      ['start', '--port', '9750', '--no-browser'],
      ['stop', '--port', '9749'],
      ['status', '--port', '9750'],
    ];

    for (const args of cases) {
      const res = spawnSync(process.execPath, [ctlEntry, ...args], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
      });
      assert.equal(
        res.status,
        2,
        `Expected exit code 2 for agy-ctl.mjs ${args.join(' ')}, got ${res.status} (stderr=${res.stderr})`,
      );
    }
  });
});

describe('core/paths.mjs FORBIDDEN_FLAVORS & path traversal guard', () => {
  it('blocks all 6 forbidden flavors and unknown flavors', () => {
    const expectedForbidden = [
      'config',
      'backups',
      'cache',
      'antigravity-browser-profile',
      'history',
      'sandbox',
    ];
    for (const fl of expectedForbidden) {
      assert.equal(FORBIDDEN_FLAVORS.has(fl), true);
      assert.throws(() => assertSafeFlavor(fl), { code: 'FORBIDDEN_FLAVOR' });
      assert.throws(() => assertSafeFlavor(fl.toUpperCase()), { code: 'FORBIDDEN_FLAVOR' });
    }

    assert.throws(() => assertSafeFlavor('arbitrary-dir'), { code: 'INVALID_FLAVOR' });
    for (const okFl of SUPPORTED_FLAVORS) {
      assert.equal(assertSafeFlavor(okFl), okFl);
    }
  });

  it('rejects unsafe conversation IDs and path traversal in resolveArtifactPath', () => {
    assert.throws(() => assertSafeConversationId('../config'), { code: 'INVALID_CONVERSATION_ID' });
    assert.throws(() => assertSafeConversationId('a/b'), { code: 'INVALID_CONVERSATION_ID' });
    assert.throws(() => assertSafeConversationId(''), { code: 'INVALID_CONVERSATION_ID' });

    const convDir = path.join(REPO_ROOT, 'synthetic-conv');
    assert.throws(
      () => resolveArtifactPath(convDir, '../../config/config.json'),
      { code: 'PATH_TRAVERSAL' },
    );
    assert.throws(
      () => resolveArtifactPath(convDir, '..\\..\\config\\config.json'),
      { code: 'PATH_TRAVERSAL' },
    );
    assert.throws(
      () => resolveArtifactPath(convDir, 'note.md:Zone.Identifier'),
      { code: 'PATH_TRAVERSAL' },
    );
    assert.throws(
      () => resolveArtifactPath(convDir, 'note.md\0.txt'),
      { code: 'PATH_TRAVERSAL' },
    );
    assert.equal(
      resolveArtifactPath(convDir, 'scratch/report.md'),
      path.resolve(convDir, 'scratch', 'report.md'),
    );
  });
});
