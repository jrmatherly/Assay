import { wrapLanguageModel, type LanguageModel } from "ai";
import { recordChatUsage } from "./credits";
import type { FallbackState } from "./credit-fallback";

type LanguageModelV3 = Parameters<typeof wrapLanguageModel>[0]["model"];

export interface ToolModelOptions {
  /** Bill each call to this user and model. Leave out for BYOK, or while payments are off. */
  meter?: { userId: string; modelKey?: string; fallbackState?: FallbackState };
  /** The turn's signal: Stop or a client disconnect cancels the tool's model call too. */
  abortSignal?: AbortSignal;
}

/**
 * The model a chat tool (or a scheduled evaluation) makes its own calls with. The orchestrator
 * bills only its own steps in `onFinish`, so each tool call is billed here, as it finishes: a turn
 * stopped while a tool runs may never reach `onFinish`. Tools only call `generateObject`, so only
 * `wrapGenerate` bills; a streaming call would go unbilled.
 */
export function toolModelForTurn(model: LanguageModel, { meter, abortSignal }: ToolModelOptions): LanguageModel {
  return wrapLanguageModel({
    model: model as LanguageModelV3,
    middleware: {
      specificationVersion: "v3",
      transformParams: async ({ params }) =>
        abortSignal
          ? { ...params, abortSignal: params.abortSignal ? AbortSignal.any([params.abortSignal, abortSignal]) : abortSignal }
          : params,
      wrapGenerate: async ({ doGenerate }) => {
        const result = await doGenerate();
        // A free fallback model answered: in the user's favour, as for the chat's own steps.
        if (meter && !meter.fallbackState?.usedFallback) {
          try {
            await recordChatUsage({
              userId: meter.userId,
              modelKey: meter.modelKey,
              inputTokens: result.usage.inputTokens.total ?? 0,
              outputTokens: result.usage.outputTokens.total ?? 0,
            });
          } catch (err) {
            console.error("[credits] failed to record tool usage:", err instanceof Error ? err.message : err);
          }
        }
        return result;
      },
    },
  });
}
