// Runs the game server and the Vite client together. Ctrl+C stops both.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const serverPort = process.env.SERVER_PORT || '3001';
const jobs = [
  ['server', { PORT: serverPort }],
  ['client', { SERVER_PORT: serverPort }],
];
let closing = false;

const children = jobs.map(([name, env]) => {
  const child = spawn('npm', ['run', 'dev', '-w', `@strike/${name}`], {
    cwd: root, env: { ...process.env, ...env, FORCE_COLOR: '1' }, shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (text) => { for (const line of text.split(/\r?\n/)) if (line.trim()) console.log(`[${name}] ${line}`); });
  }
  child.on('exit', (code) => stop(code ?? 0));
  return child;
});

function stop(code = 0) {
  if (closing) return;
  closing = true;
  for (const c of children) c.kill();
  process.exitCode = code;
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
