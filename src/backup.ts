import { lstat, stat } from "node:fs/promises";
import path from "node:path";

import { checkbox, confirm, input, password, select } from "@inquirer/prompts";
import { command } from "cmd-ts";

import { categories, planBackup, writeBackup } from "./archive";
import {
	findBrowsers,
	isDia,
	listProfiles,
	object,
	resolvePath,
} from "./browsers";

const browserDirectory = async (value: string) => {
	if (value.trim() === "") {
		return "Enter a browser user data folder.";
	}
	try {
		const profiles = await listProfiles(resolvePath(value));
		return profiles.length === 0
			? "Use the parent directory containing Default or Profile N."
			: true;
	} catch (error) {
		return error instanceof Error
			? error.message
			: "Cannot read the directory.";
	}
};

const archiveDestination = async (value: string) => {
	if (!value.toLowerCase().endsWith(".zip")) {
		return "Enter a filename ending in .zip.";
	}
	const output = resolvePath(value);
	const parent = await stat(path.dirname(output)).catch(() => undefined);
	if (parent?.isDirectory() !== true) {
		return "Choose an existing output directory.";
	}
	try {
		await lstat(output);
		return "That path already exists. Choose another filename.";
	} catch (error) {
		return object(error).code === "ENOENT"
			? true
			: "Cannot access the destination.";
	}
};

export const backup = command({
	args: {},
	description: "Choose Chromium profiles and back them up to a local ZIP",
	handler: async () => {
		const browsers = await findBrowsers();
		const directory = await select({
			choices: [
				...browsers.map((browser) => ({
					name: `${browser.name} — ${browser.directory}`,
					value: browser.directory,
				})),
				{ name: "Enter a different user data folder", value: "" },
			],
			message: "Choose a browser user data folder:",
		});
		const source =
			directory === ""
				? resolvePath(
						await input({
							message: "User data folder (the parent of Default or Profile N):",
							validate: browserDirectory,
						}),
					)
				: directory;
		const profiles = await listProfiles(source);
		if (profiles.length === 0) {
			throw new Error(`No valid Chromium profiles found in ${source}.`);
		}
		const selectedFolders = await checkbox({
			choices: profiles.map(({ folder, name }) => ({
				checked: true,
				name: name === folder ? folder : `${name} (${folder})`,
				value: folder,
			})),
			message: isDia(source)
				? "Choose profiles to back up (spaces in a shared profile stay together):"
				: "Choose profiles to back up:",
			required: true,
		});
		const chosen = await checkbox({
			choices: (Object.keys(categories) as (keyof typeof categories)[]).map(
				(value) => ({ checked: true, name: categories[value], value }),
			),
			message: "Choose the data to back up:",
			required: true,
		});
		const plan = await planBackup(
			source,
			profiles.filter(({ folder }) => selectedFolders.includes(folder)),
			chosen,
		);
		const omitted = selectedFolders.filter(
			(folder) => !plan.profiles.some((profile) => profile.folder === folder),
		);
		if (omitted.length !== 0) {
			console.log(`No selected data found in: ${omitted.join(", ")}.`);
		}
		const name =
			browsers.find((browser) => browser.directory === source)?.name ??
			(isDia(source) ? "Dia" : "Chromium");
		const label = name.toLowerCase().replaceAll(/\W+/gu, "-");
		const timestamp = new Date().toISOString().replaceAll(/[:.]/gu, "-");
		const destination = resolvePath(
			await input({
				default: path.resolve(`${label}-${timestamp}.zip`),
				message: "Backup ZIP path (edit the directory and filename):",
				validate: archiveDestination,
			}),
		);
		const encrypt = await confirm({
			default: true,
			message: "Encrypt this ZIP with a password?",
		});
		const archivePassword = encrypt
			? await password({
					mask: true,
					message: "ZIP password:",
					validate: (value) => value.length !== 0 || "Enter a password.",
				})
			: undefined;
		const sizeMiB =
			plan.files.reduce((total, file) => total + file.size, 0) / 1_048_576;
		console.log(
			`Backing up ${plan.profiles.map(({ name: profileName }) => profileName).join(", ")}: ${plan.files.length} files (${sizeMiB.toFixed(1)} MiB before compression). Skipped ${plan.skipped} cache, lock, or link paths.`,
		);
		if (
			await confirm({
				default: true,
				message: "Fully quit the browser before continuing. Create the ZIP?",
			})
		) {
			console.log(
				`Backup saved to ${await writeBackup(plan, destination, archivePassword)}`,
			);
		}
	},
	name: "backup",
});
