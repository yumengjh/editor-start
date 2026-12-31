import type { ComponentPropsWithoutRef } from "react";

// The controls own the input type, semantics and controlled value.
export type NativeInputProps = Omit<
	ComponentPropsWithoutRef<"input">,
	| "children"
	| "dangerouslySetInnerHTML"
	| "type"
	| "role"
	| "checked"
	| "defaultChecked"
	| "value"
	| "defaultValue"
	| "onChange"
>;

// The name belongs to the submitted value, not to the grouping fieldset.
export type NativeGroupProps = Omit<
	ComponentPropsWithoutRef<"fieldset">,
	"children" | "dangerouslySetInnerHTML" | "onChange"
>;
