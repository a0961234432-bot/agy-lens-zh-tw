import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const COMMIT_HASH_RE = /^[0-9a-f]{7,40}$/i;

export function isValidCommitHash(hash) {
  return typeof hash === 'string' && COMMIT_HASH_RE.test(hash);
}

function hasBrainGitRepo(convDir) {
  if (!convDir || typeof convDir !== 'string') return false;
  try {
    return fs.existsSync(path.join(convDir, '.git'));
  } catch {
    return false;
  }
}

function gitEnv() {
  return {
    ...process.env,
    GIT_OPTIONAL_LOCKS: '0',
  };
}

export async function listSnapshots(convDir, { limit = 30 } = {}) {
  if (!hasBrainGitRepo(convDir)) {
    return { available: false, reason: 'NO_BRAIN_GIT_REPO', commits: [] };
  }

  const safeLimit = Math.min(Math.max(1, Number(limit) || 30), 200);
  const args = [
    '-C',
    convDir,
    '--no-optional-locks',
    'log',
    `-n${safeLimit}`,
    '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s',
  ];

  let stdout = '';
  try {
    const res = await execFileAsync('git', args, {
      env: gitEnv(),
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
    });
    stdout = res.stdout || '';
  } catch (err) {
    const stderr = String(err?.stderr || err?.message || '');
    if (
      /does not have any commits yet/i.test(stderr) ||
      /bad default revision/i.test(stderr)
    ) {
      return { available: true, commits: [] };
    }
    throw err;
  }

  const commits = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    const parts = line.split('\x1f');
    if (parts.length < 5) continue;
    const [hash, shortHash, author, date, ...subjectParts] = parts;
    commits.push({
      hash,
      shortHash,
      author,
      date,
      subject: subjectParts.join('\x1f'),
    });
  }

  return { available: true, commits };
}

export async function readSnapshotDiff(convDir, commitHash) {
  if (!isValidCommitHash(commitHash)) {
    const err = new Error(`Invalid commit hash: ${String(commitHash)}`);
    err.code = 'INVALID_COMMIT_HASH';
    throw err;
  }

  if (!hasBrainGitRepo(convDir)) {
    return { available: false, reason: 'NO_BRAIN_GIT_REPO' };
  }

  const args = [
    '-C',
    convDir,
    '--no-optional-locks',
    'show',
    '--stat=200',
    '--patch',
    '--no-color',
    commitHash,
  ];

  const { stdout } = await execFileAsync('git', args, {
    env: gitEnv(),
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
    encoding: 'utf8',
  });

  return {
    available: true,
    commitHash,
    diffText: stdout || '',
  };
}
