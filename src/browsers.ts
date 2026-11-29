import { lstat, readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import process from "node:process";

type Browser = { name: string; directory: string };

export type Profile = { folder: string; name: string };

const locations = {
	darwin: {
		Arc: "Arc/User Data",
		Brave: "BraveSoftware/Brave-Browser",
		Chromium: "Chromium",
		Dia: "Dia/User Data",
		"Google Chrome": "Google/Chrome",
		"Google Chrome Beta": "Google/Chrome Beta",
		"Google Chrome Canary": "Google/Chrome Canary",
		"Microsoft Edge": "Microsoft Edge",
		Vivaldi: "Vivaldi",
	},
	linux: {
		Brave: "BraveSoftware/Brave-Browser",
		Chromium: "chromium",
		"Google Chrome": "google-chrome",
		"Google Chrome Beta": "google-chrome-beta",
		"Microsoft Edge": "microsoft-edge",
		Vivaldi: "vivaldi",
	},
	win32: {
		Brave: "BraveSoftware/Brave-Browser/User Data",
		Chromium: "Chromium/User Data",
		Dia: "Dia/User Data",
		"Google Chrome": "Google/Chrome/User Data",
		"Google Chrome Beta": "Google/Chrome Beta/User Data",
		"Google Chrome Canary": "Google/Chrome SxS/User Data",
		"Microsoft Edge": "Microsoft/Edge/User Data",
		Vivaldi: "Vivaldi/User Data",
	},
};

export const resolvePath = (value: string) =>
	path.resolve(
		value.startsWith("~/") ? path.join(homedir(), value.slice(2)) : value,
	);

export const object = (value: unknown): Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};

const hasCode = (error: unknown, code: string) => object(error).code === code;

export const readJson = async (filename: string): Promise<unknown> => {
	const info = await lstat(filename).catch((error: unknown) => {
		if (hasCode(error, "ENOENT")) {
			return undefined;
		}
		throw error;
	});
	if (info === undefined) {
		return undefined;
	}
	if (!info.isFile()) {
		throw new Error(`Expected a regular file: ${filename}`);
	}
	return JSON.parse(await readFile(filename, "utf8")) as unknown;
};

export const requireClosedBrowser = async (directory: string) => {
	if (process.platform === "win32") {
		return;
	}
	// A live Chromium lock can be a dangling symlink.
	const lock = await lstat(path.join(directory, "SingletonLock")).catch(
		(error: unknown) => {
			if (hasCode(error, "ENOENT")) {
				return undefined;
			}
			throw error;
		},
	);
	if (lock !== undefined) {
		throw new Error(
			`Browser lock found in ${directory}. Fully quit the browser before backing it up.`,
		);
	}
};

export const isDia = (directory: string) =>
	path.basename(directory) === "User Data" &&
	path.basename(path.dirname(directory)) === "Dia";

const profileMarkers = new Set([
	"Preferences",
	"Secure Preferences",
	"History",
	"Bookmarks",
	"Cookies",
	"tabs.db",
]);

export const listProfiles = async (directory: string): Promise<Profile[]> => {
	const entries = await readdir(directory, { withFileTypes: true });
	const state = object(await readJson(path.join(directory, "Local State")));
	const registry = object(state.profile);
	const cache = object(registry.info_cache);
	const order: unknown[] = Array.isArray(registry.profiles_order)
		? registry.profiles_order
		: [];
	const folders = new Set(
		entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
	);
	const candidates = new Set([...order, ...Object.keys(cache), ...folders]);
	const profiles: Profile[] = [];
	for (const folder of candidates) {
		if (
			typeof folder !== "string" ||
			!folders.has(folder) ||
			folder.startsWith(".") ||
			folder === "Guest Profile" ||
			folder === "System Profile"
		) {
			continue;
		}
		if (
			!Object.hasOwn(cache, folder) &&
			folder !== "Default" &&
			!/^Profile \d+$/u.test(folder)
		) {
			continue;
		}
		const files = await readdir(path.join(directory, folder), {
			withFileTypes: true,
		});
		if (
			!files.some((entry) => entry.isFile() && profileMarkers.has(entry.name))
		) {
			continue;
		}
		const { name } = object(cache[folder]);
		profiles.push({
			folder,
			name: typeof name === "string" && name.trim() !== "" ? name : folder,
		});
	}
	return profiles;
};

export const findBrowsers = async (): Promise<Browser[]> => {
	const home = homedir();
	const candidates: Browser[] = [];
	switch (process.platform) {
		case "darwin": {
			const base = path.join(home, "Library", "Application Support");
			candidates.push(
				...Object.entries(locations.darwin).map(([name, directory]) => ({
					directory: path.join(base, directory),
					name,
				})),
			);
			break;
		}
		case "linux": {
			const config = process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
			candidates.push(
				...Object.entries(locations.linux).map(([name, directory]) => ({
					directory: path.join(
						name.startsWith("Google Chrome")
							? (process.env.CHROME_CONFIG_HOME ?? config)
							: config,
						directory,
					),
					name,
				})),
			);
			break;
		}
		case "win32": {
			const base =
				process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
			candidates.push(
				...Object.entries(locations.win32).map(([name, directory]) => ({
					directory: path.join(base, directory),
					name,
				})),
			);
			const packages = await readdir(path.join(base, "Packages")).catch(
				() => [],
			);
			for (const name of packages.filter((entry) =>
				entry.startsWith("TheBrowserCompany.Dia_"),
			)) {
				candidates.push({
					directory: path.join(
						base,
						"Packages",
						name,
						"LocalCache",
						"Local",
						"Dia",
						"User Data",
					),
					name: "Dia (packaged)",
				});
			}
			break;
		}
		default:
			return [];
	}
	const usable = await Promise.all(
		candidates.map(async (candidate) => {
			const profiles = await listProfiles(candidate.directory).catch(() => []);
			return profiles.length === 0 ? undefined : candidate;
		}),
	);
	return usable.filter((browser) => browser !== undefined);
};
