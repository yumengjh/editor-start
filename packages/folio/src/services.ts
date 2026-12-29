/**
 * What one plugin does for others, named after what is done and not after who
 * does it: neither knows the other. The types are here because both sides are
 * written to them; keep each as small as what is asked for.
 */
export interface Services {
	/** Someone to give a task to, in words. */
	assistant: AssistantService;
}

export interface AssistantService {
	/**
	 * `text` is what the user sees of it, `prompt` what the assistant is told
	 * instead. It works in the document itself, or proposes changes there.
	 */
	ask(what: { text: string; prompt?: string }): void;
}
