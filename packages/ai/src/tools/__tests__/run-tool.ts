import type { LanguageModel, Tool } from "ai";

/**
 * Calls a tool's `execute` with the input type-checked against the tool's schema, after defaults
 * apply. `model` is outside every schema: the orchestrator adds it beside `userId` for the drafting tools.
 */
export async function runTool<I, O>(tool: Tool<I, O>, input: NoInfer<I> & { model?: LanguageModel }): Promise<O> {
  if (!tool.execute) throw new Error("the tool has no execute");
  return (await tool.execute(input, { toolCallId: "test", messages: [] })) as O;
}
