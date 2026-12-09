/** The chat prompt that evaluates a job. The evaluation card renders only on /dashboard, so callers send it there. */
export function evaluatePrompt(jobId: number): string {
  return `Evaluate how well the job with ID ${jobId} fits me`;
}
