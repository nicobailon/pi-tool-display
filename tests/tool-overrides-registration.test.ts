import assert from "node:assert/strict";
import test from "node:test";
import {
	createBashToolDefinition,
	createEditToolDefinition,
	createFindToolDefinition,
	createGrepToolDefinition,
	createLsToolDefinition,
	createReadToolDefinition,
	createWriteToolDefinition,
	type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { registerToolDisplayOverrides } from "../src/tool-overrides.ts";
import { DEFAULT_TOOL_DISPLAY_CONFIG } from "../src/types.ts";

const TEST_CWD = "/tmp/pi-tool-display-test";

interface RegisteredToolLike {
	name: string;
	description: string;
	parameters: unknown;
	promptSnippet?: string;
	promptGuidelines?: string[];
}

function createExtensionApiStub(): {
	api: ExtensionAPI;
	registeredTools: RegisteredToolLike[];
} {
	const registeredTools: RegisteredToolLike[] = [];
	const api = {
		registerTool(tool: RegisteredToolLike): void {
			registeredTools.push(tool);
		},
		on(_event: string, handler: (event: unknown, ctx: { cwd: string }) => Promise<void> | void): void {
			void handler({}, { cwd: TEST_CWD });
		},
	} as unknown as ExtensionAPI;

	return { api, registeredTools };
}

function createBuiltInDefinitions(cwd: string) {
	return {
		read: createReadToolDefinition(cwd),
		grep: createGrepToolDefinition(cwd),
		find: createFindToolDefinition(cwd),
		ls: createLsToolDefinition(cwd),
		bash: createBashToolDefinition(cwd),
		edit: createEditToolDefinition(cwd),
		write: createWriteToolDefinition(cwd),
	};
}

test("registerToolDisplayOverrides copies built-in prompt metadata onto overridden tools", () => {
	const { api, registeredTools } = createExtensionApiStub();

	registerToolDisplayOverrides(api, () => DEFAULT_TOOL_DISPLAY_CONFIG);

	assert.equal(registeredTools.length, 7);

	const byName = new Map(registeredTools.map((tool) => [tool.name, tool]));
	const builtInDefinitions = createBuiltInDefinitions(TEST_CWD);

	for (const [name, builtInTool] of Object.entries(builtInDefinitions)) {
		const registeredTool = byName.get(name);
		assert.ok(registeredTool, `expected '${name}' to be registered`);
		assert.equal(registeredTool.promptSnippet, builtInTool.promptSnippet);
	}

	assert.deepEqual(byName.get("read")?.promptGuidelines, builtInDefinitions.read.promptGuidelines);
	assert.deepEqual(byName.get("edit")?.promptGuidelines, builtInDefinitions.edit.promptGuidelines);
	assert.deepEqual(byName.get("write")?.promptGuidelines, builtInDefinitions.write.promptGuidelines);
	assert.equal(byName.get("grep")?.promptGuidelines, undefined);
	assert.equal(byName.get("find")?.promptGuidelines, undefined);
	assert.equal(byName.get("ls")?.promptGuidelines, undefined);
	assert.equal(byName.get("bash")?.promptGuidelines, undefined);
});

test("registerToolDisplayOverrides clones built-in parameter schemas so Pi TUI keeps extension renderers active", () => {
	const { api, registeredTools } = createExtensionApiStub();

	registerToolDisplayOverrides(api, () => DEFAULT_TOOL_DISPLAY_CONFIG);

	const byName = new Map(registeredTools.map((tool) => [tool.name, tool]));
	const builtInDefinitions = createBuiltInDefinitions(TEST_CWD);

	for (const [name, builtInTool] of Object.entries(builtInDefinitions)) {
		const registeredTool = byName.get(name);
		assert.ok(registeredTool, `expected '${name}' to be registered`);
		assert.notEqual(
			registeredTool.parameters,
			builtInTool.parameters,
			`expected '${name}' to use a cloned parameter object`,
		);
		assert.deepEqual(registeredTool.parameters, builtInTool.parameters);
	}
});
