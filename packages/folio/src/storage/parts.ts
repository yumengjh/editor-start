/**
 * A part of what is kept, as a user would name it: "Conversations", "Memory".
 * Only says which records it is; reading, comparing and writing them is the
 * same for all.
 */
export interface RecordPart {
	/** "agent/memory": the plugin's name first. It is in files, so it stays. */
	id: string;
	/** Message key or literal text. */
	title: string;
	/** `keys`: only those that begin with one of these. */
	records: { name: string; keys?: string[] }[];
	/** Keys and passwords: only into a file with a password. */
	secret?: boolean;
	/** Few want it: not chosen at first. */
	optional?: boolean;
}
