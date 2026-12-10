// What the server says when it cannot start: a sentence that names the cause and the remedy, for each code the start can meet (never a raw code such as `cannotOpen`).
// The same words serve the `ready` command. English only: it is the server's console, read by whoever runs it.
import type { BaseFileErrorCode } from '../main/db/file-format';

const FILE: Record<BaseFileErrorCode, string> = {
  fileMissing: 'there is no such file. Check the path given to --base. In Docker, the folder that holds the base must be mounted into the container (volumes: ./data:/data) and the file name must be the one on the command line.',
  fileDenied: 'the user that runs the server may not read this file. In Docker the server runs as user id 1000: run `chown -R 1000:1000 data` on the mounted folder (or start the container with --user set to the owner of the file). On Linux, give that user read access to the file and to every folder above it.',
  fileInUse: 'another program holds the file open (an editor, a synchronisation client, a backup). Close it, or serve a copy.',
  notBasecraft: 'this is not a BaseCraft file. --base takes a published base: a .basecraftr file made by "Publish for web" (File > Save As).',
  damaged: 'the file is damaged (it was cut short, or its first page was overwritten). Open the original in BaseCraft and use Compact and Repair, then publish again; or restore a backup.',
  newerMajor: 'the file was made by a newer BaseCraft than this server. Update the server to the version that published it.',
  needsMigration: 'the file is in an older format. Open it once in BaseCraft (it is upgraded there), then publish it again.',
  needsDesigner: 'the file is in an older format and its upgrade needs the designer. Open it in BaseCraft, then publish it again.',
  exists: 'a file with this name already exists.',
  pathTooLong: 'the path is too long for Windows (260 characters, with the files SQLite makes beside the base). Move the base to a shorter path.',
  cannotOpen: 'the file cannot be read as a BaseCraft database (unreadable, or its version information is missing). Check that the copy to the server was complete (compare the file size), and publish it again.',
};

const code = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? '');

/** The reason a base file cannot be served, with what to do about it. */
export function explainBase(e: unknown, file: string): string {
  const m = (e as Error | null)?.message ?? '';
  const c = (code(e) in FILE ? code(e) : m in FILE ? m : code(e) === 'ENOENT' || code(e) === 'ENOTDIR' ? 'fileMissing' : code(e) === 'EACCES' || code(e) === 'EPERM' ? 'fileDenied' : '') as BaseFileErrorCode;
  if (c in FILE) return `${file}: ${FILE[c]}`;
  return `${file}: ${(e as Error).message}`;
}

/** The reason the server cannot listen. */
export function explainListen(e: unknown, host: string, port: number): string {
  switch (code(e)) {
    case 'EADDRINUSE': return `port ${port} on ${host} is already used by another program (often another copy of this server). Choose another port with --port, or stop the program that holds it.`;
    case 'EACCES': return `the server may not listen on port ${port}: ports below 1024 need special rights on Linux. Use a port above 1024 (--port 8080) and let a reverse proxy listen on 443.`;
    case 'EADDRNOTAVAIL': return `${host} is not an address of this machine. Use --host 127.0.0.1 (this machine only), --host 0.0.0.0 (every address, behind a reverse proxy) or one of the machine's own addresses.`;
    default: return `the server cannot listen on ${host}:${port}: ${(e as Error).message}`;
  }
}

/** The reason a file the server must write (the audit log, the token file, the users file) cannot be written. */
export function explainWrite(e: unknown, file: string): string {
  switch (code(e)) {
    case 'EACCES': case 'EPERM': return `${file}: the user that runs the server may not write here. In Docker: \`chown -R 1000:1000 data\` on the mounted folder (the server runs as user id 1000).`;
    case 'EROFS': return `${file}: the folder is mounted read-only. Mount the data folder writable (in Docker, without :ro) or give --audit / --tokenFile a path in a writable folder.`;
    case 'ENOENT': case 'ENOTDIR': return `${file}: the folder does not exist. Create it, or mount it into the container.`;
    default: return `${file}: ${(e as Error).message}`;
  }
}
