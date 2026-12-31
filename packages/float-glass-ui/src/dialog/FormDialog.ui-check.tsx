import { UiProvider } from "@yumg/float-glass/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FormDialog } from "./FormDialog";

it("labels the native dialog and preserves native form controls during server rendering", () => {
	const markup = renderToStaticMarkup(
		<UiProvider>
			<FormDialog
				title="Rename"
				submitLabel="Save"
				cancelLabel="Cancel"
				errorLabel="Please try again"
				returnFocusTo={null}
				onSubmit={() => {}}
			>
				<label>
					Name
					<input name="title" required defaultValue="Note" />
				</label>
			</FormDialog>
		</UiProvider>,
	);
	const titleId = markup.match(/aria-labelledby="([^"]+)"/)?.[1];
	expect(titleId).toBeTruthy();
	expect(markup).toContain(`<h2 id="${titleId}">Rename</h2>`);
	expect(markup).toContain("<dialog");
	expect(markup).toContain('name="title"');
	expect(markup).toMatch(/type="button"[^>]*>Cancel/);
	expect(markup).toMatch(/type="submit"[^>]*>Save/);
});
