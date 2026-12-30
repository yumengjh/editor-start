/**
 * A tiny copy of a picture that is shown until the picture is stored. `id` keeps
 * two of them apart, also those of the same picture.
 */
const START = "data:image/png;for=";

export const standInUrl = (png: string, id: string) =>
	png.replace(/^data:image\/png/, `${START}${id}`);
export const isStandIn = (src: string) => src.startsWith(START);
