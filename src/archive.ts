import {
	link,
	lstat,
	mkdtemp,
	open,
	readdir,
	realpath,
	rm,
} from "node:fs/promises";
import path from "node:path";

import { BlobReader, TextReader, ZipReader, ZipWriter } from "@zip.js/zip.js";

import { isDia, object, readJson, requireClosedBrowser } from "./browsers";
import type { Profile } from "./browsers";

export const categories = {
	bookmarks: "Bookmarks",
	cookies: "Cookies, including extension and partitioned cookie databases",
	extensions: "Extensions and their settings",
	history: "History (browsing and downloads)",
	other: "Other profile data, including preferences and saved-login files",
	storage: "Local Storage, Session Storage and IndexedDB",
	tabs: "Open tabs and spaces",
};

type Category = keyof typeof categories;
type File = { name: string; filename: string; size: number };
type BackupPlan = {
	directory: string;
	profiles: Profile[];
	files: File[];
	legacySpaces?: string;
	skipped: number;
};

const legacySpacesName = "StorableProfileContainers.json";
const manifestName = "chromium-migration.json";

const caches = new Set([
	"cache",
	"cache_data",
	"cachestorage",
	"code cache",
	"media cache",
	"gpucache",
	"gpupersistentcache",
	"shadercache",
	"grshadercache",
	"graphitedawncache",
	"dawncache",
	"dawngraphitecache",
	"dawnwebgpucache",
	"component_crx_cache",
	"extensions_crx_cache",
	"blobstorage",
	"shared dictionary",
	"scriptcache",
]);
const transient = new Set([
	"lock",
	"lockfile",
	"singletonlock",
	"singletoncookie",
	"singletonsocket",
	".ds_store",
	"browsermetrics-spare.pma",
	"browsermetrics.pma",
]);
const sessionNames = new Set([
	"Sessions",
	"Sessions_Encrypted",
	"Current Session",
	"Last Session",
	"Current Tabs",
	"Last Tabs",
]);
const webStorage = new Set([
	"Local Storage",
	"Session Storage",
	"IndexedDB",
	"WebStorage",
]);
const regularDb = /-(?:journal|wal|shm)$/u;

const categorize = (parts: string[]): Category => {
	const root = parts[0] ?? "";
	const name = (parts.at(-1) ?? "").replace(regularDb, "");
	if (
		name === "Cookies" ||
		name === "Extension Cookies" ||
		name === "Cookies.sqlite"
	) {
		return "cookies";
	}
	if (root.replace(regularDb, "") === "History") {
		return "history";
	}
	if (root === "Bookmarks" || root === "Bookmarks.bak") {
		return "bookmarks";
	}
	if (
		/^(?:(?:Local |Sync |Managed )?Extension Settings|Extensions|Extension (?:State|Rules|Scripts|Storage|Activity))$/u.test(
			root,
		) ||
		(root === "Storage" && parts[1] === "ext") ||
		(parts.includes("IndexedDB") &&
			parts.some((part) => part.startsWith("chrome-extension_")))
	) {
		return "extensions";
	}
	if (parts.some((part) => webStorage.has(part))) {
		return "storage";
	}
	const tabDb = root.replace(regularDb, "");
	if (sessionNames.has(root) || tabDb === "tabs.db" || tabDb === "spaces.db") {
		return "tabs";
	}
	return "other";
};

const safeName = (name: string) => {
	// oxlint-disable-next-line eslint/no-control-regex -- Control characters cannot be used in ZIP paths.
	const unsafe = /[. ]$|[<>:"/\\|?*\u0000-\u001F\u007F]/u;
	return name !== "" && !unsafe.test(name);
};

const collect = async (
	root: string,
	parts: string[],
	selected: Set<Category>,
	plan: BackupPlan,
): Promise<void> => {
	const directory = path.join(root, ...parts);
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		const name = entry.name.toLowerCase();
		if (
			caches.has(name) ||
			transient.has(name) ||
			(!entry.isFile() && !entry.isDirectory())
		) {
			plan.skipped += 1;
			continue;
		}
		const child = [...parts, entry.name];
		if (!safeName(entry.name)) {
			throw new Error(`Cannot archive non-portable path: ${child.join("/")}`);
		}
		if (entry.isDirectory()) {
			await collect(root, child, selected, plan);
		} else if (selected.has(categorize(child.slice(1)))) {
			const filename = path.join(directory, entry.name);
			const info = await lstat(filename);
			if (!info.isFile()) {
				throw new Error(`Profile changed while scanning: ${filename}`);
			}
			plan.files.push({ filename, name: child.join("/"), size: info.size });
		}
	}
};

const readLegacySpaces = async (directory: string, folders: Set<string>) => {
	if (!isDia(directory) || folders.size === 0) {
		return undefined;
	}
	const data = await readJson(
		path.join(path.dirname(directory), legacySpacesName),
	);
	if (data === undefined) {
		return undefined;
	}
	const { containers, version } = object(data);
	if (!Array.isArray(containers)) {
		throw new TypeError(`Invalid Dia space list in ${legacySpacesName}.`);
	}
	const owners = new Set<string>();
	const selected = containers.filter((container: unknown) => {
		const owner = object(object(container).id).profileID ?? "Default";
		if (typeof owner !== "string" || !Array.isArray(object(container).tabs)) {
			throw new TypeError(`Invalid Dia space in ${legacySpacesName}.`);
		}
		if (!folders.has(owner)) {
			return false;
		}
		owners.add(owner);
		return true;
	});
	return selected.length === 0
		? undefined
		: { data: JSON.stringify({ containers: selected, version }), owners };
};

export const planBackup = async (
	directory: string,
	profiles: Profile[],
	categoriesToBackUp: Category[],
): Promise<BackupPlan> => {
	await requireClosedBrowser(directory);
	const plan: BackupPlan = {
		directory: await realpath(directory),
		files: [],
		profiles: [],
		skipped: 0,
	};
	const selection = new Set(categoriesToBackUp);
	const fallback = new Set<string>();
	const included = new Set<string>();
	const folders = new Set<string>();
	for (const profile of profiles) {
		const { folder } = profile;
		const normalized = folder.normalize("NFC").toLowerCase();
		if (folders.has(normalized) || !safeName(folder)) {
			throw new Error(`Invalid profile folder: ${folder}`);
		}
		const info = await lstat(path.join(plan.directory, folder));
		if (!info.isDirectory()) {
			throw new Error(`Invalid profile folder: ${folder}`);
		}
		folders.add(normalized);
		const start = plan.files.length;
		await collect(plan.directory, [folder], selection, plan);
		const files = plan.files.slice(start);
		if (files.length !== 0) {
			included.add(folder);
		}
		if (!selection.has("tabs")) {
			continue;
		}
		const tabs = files.find(({ name }) => name === `${folder}/tabs.db`);
		if (
			tabs?.size === 0 ||
			(tabs === undefined &&
				files.some(({ name }) => name.startsWith(`${folder}/tabs.db-`)))
		) {
			throw new Error(`Missing or empty Dia tabs database in ${folder}.`);
		}
		if (tabs === undefined) {
			fallback.add(folder);
		}
	}
	const legacy = await readLegacySpaces(directory, fallback);
	plan.legacySpaces = legacy?.data;
	plan.profiles = profiles.filter(
		({ folder }) => included.has(folder) || legacy?.owners.has(folder) === true,
	);
	if (plan.files.length === 0 && plan.legacySpaces === undefined) {
		throw new Error(
			"No files found for the selected profiles and data categories.",
		);
	}
	return plan;
};

export const writeBackup = async (
	plan: BackupPlan,
	output: string,
	password?: string,
) => {
	const outputDirectory = await realpath(path.dirname(output));
	const destination = path.join(outputDirectory, path.basename(output));
	const within = path.relative(plan.directory, destination);
	if (
		within === "" ||
		(within !== ".." &&
			!within.startsWith(`..${path.sep}`) &&
			!path.isAbsolute(within))
	) {
		throw new Error(
			"Choose a destination outside the browser user data folder.",
		);
	}
	const staging = await mkdtemp(
		path.join(outputDirectory, ".chromium-migration-"),
	);
	const temporaryZip = path.join(staging, "backup.zip");
	const manifest = JSON.stringify({ profiles: plan.profiles, version: 1 });
	try {
		await requireClosedBrowser(plan.directory);
		const handle = await open(temporaryZip, "wx", 0o600);
		try {
			const zip = new ZipWriter(
				new WritableStream<Uint8Array>({
					write: (chunk) => handle.writeFile(chunk),
				}),
				{
					encryptionStrength: 3,
					password,
					useWebWorkers: false,
				},
			);
			await zip.add(manifestName, new TextReader(manifest));
			if (plan.legacySpaces !== undefined) {
				await zip.add(legacySpacesName, new TextReader(plan.legacySpaces));
			}
			for (const file of plan.files) {
				const [filename, info] = await Promise.all([
					realpath(file.filename),
					lstat(file.filename),
				]);
				if (
					filename !== file.filename ||
					!info.isFile() ||
					info.size !== file.size
				) {
					throw new Error(`Profile changed while backing up: ${file.filename}`);
				}
				await zip.add(file.name, new BlobReader(Bun.file(filename)));
			}
			await zip.close();
		} finally {
			await handle.close();
		}
		await requireClosedBrowser(plan.directory);
		const expected = new Map<string, number>([
			[manifestName, Buffer.byteLength(manifest)],
			...plan.files.map(({ name, size }): [string, number] => [name, size]),
		]);
		if (plan.legacySpaces !== undefined) {
			expected.set(legacySpacesName, Buffer.byteLength(plan.legacySpaces));
		}
		const names = new Set(
			[...expected.keys()].map((name) => name.normalize("NFC").toLowerCase()),
		);
		if (names.size !== expected.size) {
			throw new Error("The selected files have conflicting names.");
		}
		const reader = new ZipReader(new BlobReader(Bun.file(temporaryZip)), {
			useWebWorkers: false,
		});
		try {
			for (const entry of await reader.getEntries()) {
				if (
					entry.uncompressedSize !== expected.get(entry.filename) ||
					entry.encrypted !== (password !== undefined)
				) {
					throw new Error(`Unexpected ZIP entry: ${entry.filename}`);
				}
				expected.delete(entry.filename);
			}
		} finally {
			await reader.close();
		}
		if (expected.size !== 0) {
			throw new Error("The ZIP is missing selected files.");
		}
		await link(temporaryZip, destination);
		return destination;
	} finally {
		await rm(staging, { force: true, recursive: true });
	}
};
