import type { Config } from "@oxiul/configs";
import { getCheckJob } from "@oxiul/configs/workflows";

export default {
	workflows: {
		jobs: {
			test: getCheckJob({ name: "Tests", steps: [{ run: "bun test" }] }),
		},
	},
} satisfies Config;
