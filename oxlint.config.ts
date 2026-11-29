import { getLintConfig } from "@oxiul/configs";

export default await getLintConfig({
	env: {
		bun: true,
		node: true,
	},
	rules: { "eslint/no-magic-numbers": "off" },
});
