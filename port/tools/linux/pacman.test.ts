import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeFolder, fakeVscodeSrc, stable } from './fixture.ts';

const skip = process.platform !== 'linux' || !Bun.which('tar') || !Bun.which('zstd');
const pacmanArch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
setDefaultTimeout(30_000);

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function build(product: Record<string, unknown> | null = stable, umask?: string) {
	const dir = mkdtempSync(join(tmpdir(), 'pacman-test-'));
	dirs.push(dir);
	const src = join(dir, 'vscode');
	const folder = join(dir, 'GHS-Editor-linux-x64');
	fakeVscodeSrc(src);
	fakeFolder(folder, product);
	if (umask) {
		Bun.spawnSync(['chmod', '-R', 'go-rwx', folder]);
	}
	const pkg = join(dir, 'out.pacman');
	const command = [join(import.meta.dir, 'pacman'), folder, pkg];
	const result = Bun.spawnSync(umask ? ['sh', '-c', `umask ${umask} && exec "$@"`, 'sh', ...command] : command, { env: { ...process.env, VSCODE_SRC: src } });
	const pkginfo = () => Bun.spawnSync(['tar', '--zstd', '-xOf', pkg, '.PKGINFO']).stdout.toString();
	const listing = () => Bun.spawnSync(['tar', '--zstd', '-tvf', pkg]).stdout.toString();
	return { code: result.exitCode, stderr: result.stderr.toString(), pkg, pkginfo, listing };
}

test.skipIf(skip)('PKGINFO names the package, its version, arch and dependencies, without Microsoft', () => {
	const { code, pkginfo } = build();
	expect(code).toBe(0);
	const info = pkginfo();
	expect(info).toContain('pkgname = ghs-editor\n');
	expect(info).toMatch(/^pkgver = 1\.150\.0\.1-\d+$/m);
	expect(info).toContain(`arch = ${pacmanArch}\n`);
	expect(info).toContain('license = Apache-2.0\n');
	for (const dependency of ['ca-certificates', 'curl', 'glibc', 'webkit2gtk-4.1', 'xdg-utils']) {
		expect(info).toContain(`depend = ${dependency}\n`);
	}
	expect(info).not.toMatch(/microsoft|visual-studio/i);
});

test.skipIf(skip)('an insider build sorts before the stable build of the same version', () => {
	const { code, pkginfo } = build({ ...stable, version: '1.150.0-insider', release: 2, quality: 'insider' });
	expect(code).toBe(0);
	const pkgver = pkginfo().match(/^pkgver = (.+)$/m)?.[1] ?? '';
	expect(pkgver).toMatch(/^1\.150\.0\.2insider-\d+$/);
	if (Bun.which('vercmp')) {
		const compare = Bun.spawnSync(['vercmp', pkgver, '1.150.0.2-1']).stdout.toString().trim();
		expect(compare).toBe('-1');
	}
});

test.skipIf(skip)('the files sit where VS Code\'s package puts them, owned by root', () => {
	const { code, listing } = build();
	expect(code).toBe(0);
	const lines = listing().trim().split('\n');
	expect(lines[0]).toMatch(/\.PKGINFO$/);
	for (const line of lines) {
		expect(line.split(/\s+/)[1]).toBe('0/0');
	}
	const paths = lines.map(line => line.replace(/^(\S+\s+){5}/, ''));
	for (const path of [
		'usr/share/ghs-editor/ghs-editor',
		'usr/share/ghs-editor/bin/ghs-editor',
		'usr/share/ghs-editor/resources/app/product.json',
		'usr/share/applications/com.ghsjulian.ghs-editor.desktop',
		'usr/share/applications/com.ghsjulian.ghs-editor.UrlHandler.desktop',
		'usr/share/appdata/com.ghsjulian.ghs-editor.appdata.xml',
		'usr/share/mime/packages/ghs-editor-workspace.xml',
		'usr/share/pixmaps/ghs-editor.png',
		'usr/share/bash-completion/completions/ghs-editor',
		'usr/share/zsh/site-functions/_ghs-editor',
	]) {
		expect(paths).toContain(path);
	}
	expect(paths).toContain('usr/bin/ghs-editor -> /usr/share/ghs-editor/bin/ghs-editor');
});

test.skipIf(skip || !Bun.which('pacman'))('pacman reads the built .pacman package metadata and file list', () => {
	const { code, pkg } = build();
	expect(code).toBe(0);
	const info = Bun.spawnSync(['pacman', '-Qpi', pkg]);
	expect(info.exitCode).toBe(0);
	expect(info.stdout.toString()).toContain('ghs-editor');
	const files = Bun.spawnSync(['pacman', '-Qpl', pkg]);
	expect(files.exitCode).toBe(0);
	expect(files.stdout.toString()).toContain('ghs-editor /usr/bin/ghs-editor');
});

test.skipIf(skip)('a folder without resources/app/product.json fails', () => {
	const { code, stderr } = build(null);
	expect(code).not.toBe(0);
	expect(stderr).toContain('product.json');
});

test.skipIf(skip)('a folder made under a umask of 077 still installs folders 0755 and files 0644', () => {
	const { code, listing } = build(stable, '077');
	expect(code).toBe(0);
	const lines = listing().trim().split('\n');
	for (const line of lines.filter(line => line.startsWith('d'))) {
		expect(line.split(/\s+/)[0]).toBe('drwxr-xr-x');
	}
	expect(lines.some(line => line.startsWith('-rw-r--r--') && line.endsWith(' usr/share/ghs-editor/resources/app/product.json'))).toBe(true);
});
