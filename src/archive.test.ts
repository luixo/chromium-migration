import { expect, onTestFinished, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { BlobReader, TextWriter, ZipReader } from "@zip.js/zip.js";

import { planBackup, writeBackup } from "./archive";
import { listProfiles } from "./browsers";

const workspace = async () => {
	const root = await mkdtemp(path.join(tmpdir(), "chromium-migration-test-"));
	onTestFinished(() => rm(root, { force: true, recursive: true }));
	return root;
};

const put = async (root: string, relative: string, text: string) => {
	const filename = path.join(root, relative);
	await mkdir(path.dirname(filename), { recursive: true });
	await writeFile(filename, text);
};

test("backs up selected data from multiple profiles to an encrypted ZIP", async () => {
	const root = await workspace();
	const browser = path.join(root, "User Data");
	await put(
		browser,
		"Local State",
		JSON.stringify({ profile: { info_cache: { Default: { name: "Work" } } } }),
	);
	await put(browser, "Default/History", "history fixture");
	await put(
		browser,
		"Default/Storage/ext/a/partition/Network/Cookies",
		"cookie fixture",
	);
	await put(
		browser,
		"Default/Local Extension Settings/a/data",
		"extension fixture",
	);
	await put(
		browser,
		"Default/Storage/ext/a/partition/GPUCache/block",
		"cache fixture",
	);
	await put(browser, "Profile 1/Bookmarks", "bookmarks fixture");
	await put(browser, "Profile 1/Sessions/Session_1", "tabs fixture");
	await put(browser, "Profile 2/History", "unselected profile fixture");

	const profiles = await listProfiles(browser);
	expect(profiles.find(({ folder }) => folder === "Default")?.name).toBe(
		"Work",
	);
	const plan = await planBackup(
		browser,
		profiles.filter(({ folder }) => folder !== "Profile 2"),
		["bookmarks", "cookies", "extensions", "tabs"],
	);
	const destination = path.join(root, "my custom backup.zip");
	const password = "fictional test password";
	await writeBackup(plan, destination, password);

	const archive = new ZipReader(new BlobReader(Bun.file(destination)), {
		useWebWorkers: false,
	});
	try {
		const entries = await archive.getEntries();
		expect(entries.map(({ filename }) => filename).toSorted()).toEqual([
			"Default/Local Extension Settings/a/data",
			"Default/Storage/ext/a/partition/Network/Cookies",
			"Profile 1/Bookmarks",
			"Profile 1/Sessions/Session_1",
			"chromium-migration.json",
		]);
		expect(entries.every(({ encrypted }) => encrypted)).toBe(true);
		const tabs = entries.find(
			(entry) => entry.filename === "Profile 1/Sessions/Session_1",
		);
		if (tabs === undefined || tabs.directory) {
			throw new Error("Missing tab session");
		}
		expect(
			await tabs.getData(new TextWriter(), { checkCrc32: true, password }),
		).toBe("tabs fixture");
	} finally {
		await archive.close();
	}

	await rejects(writeBackup(plan, destination), { code: "EEXIST" });
	const contents = await readdir(root);
	expect(contents.toSorted()).toEqual(["User Data", "my custom backup.zip"]);
});

test("keeps all legacy Dia spaces belonging to a selected profile", async () => {
	const root = await workspace();
	const dia = path.join(root, "Dia");
	const browser = path.join(dia, "User Data");
	await put(browser, "Default/Preferences", "{}");
	await put(browser, "Profile 1/Preferences", "{}");
	const personal = { id: { profileID: "Default" }, tabs: ["personal"] };
	const work = { id: { profileID: "Default" }, tabs: ["work"] };
	const other = { id: { profileID: "Profile 1" }, tabs: ["other"] };
	await put(
		dia,
		"StorableProfileContainers.json",
		JSON.stringify({ containers: [personal, work, other], version: 1 }),
	);

	const plan = await planBackup(
		browser,
		[{ folder: "Default", name: "Default" }],
		["tabs"],
	);
	expect(plan.legacySpaces).toBe(
		JSON.stringify({ containers: [personal, work], version: 1 }),
	);
	expect(plan.profiles.map(({ folder }) => folder)).toEqual(["Default"]);
});
