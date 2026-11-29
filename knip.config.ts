import { getKnipConfig } from "@oxiul/configs";

export default await getKnipConfig({
	options: { eslint: false, vitest: false, workspaces: true },
	workspaces: { ".": { entry: ["oxiul.config.ts"] } },
});
