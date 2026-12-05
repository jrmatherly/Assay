import type { FlexibleSchema } from "ai";
import { z } from "zod";

/**
 * A tool's input schema as the Zod schema it was built from. AI SDK v6 types `inputSchema` as
 * `FlexibleSchema`, which has no `safeParse`; this checks it really is Zod and keeps its type.
 */
export function zodInput<T>(tool: { inputSchema: FlexibleSchema<T> }): z.ZodType<T> {
  if (!(tool.inputSchema instanceof z.ZodType)) throw new Error("the tool's inputSchema is not a Zod schema");
  return tool.inputSchema as z.ZodType<T>;
}
