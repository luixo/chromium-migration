import process from "node:process";

import { run, subcommands } from "cmd-ts";

import { backup } from "./backup";

const cli = subcommands({
	cmds: { backup },
	description: "Migrate Chromium browser profiles",
	name: "chromium-migration",
});

try {
	await run(cli, process.argv.slice(2));
} catch (error) {
	if (!(error instanceof Error) || error.name !== "ExitPromptError") {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
