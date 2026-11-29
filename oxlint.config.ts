import { getLintConfig } from "@oxiul/configs";

export default await getLintConfig({
	env: {
		bun: true,
		node: true,
	},
	overrides: [
		{
			files: ["src/index.ts"],
			rules: { "node/no-top-level-await": "off" },
		},
	],
	rules: { "eslint/no-magic-numbers": "off" },
	serverSide: {
		allowConsole: ["src/index.ts", "src/backup.ts"],
		files: ["src/**/*.ts"],
	},
});
