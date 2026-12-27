/** What the screen for it does, for whoever says in numbers what is wanted. */

import { type Cut, cutOf } from "../../edit/cut";
import { flipArea, type Pose, posed, turnAreaLeft } from "./crop";
import {
	closePicture,
	openPicture,
	PictureError,
	savePicture,
} from "./picture";

export async function cutPicture(src: string, cut: Cut): Promise<File> {
	const picture = await openPicture(src);
	try {
		const found = cutOf(picture, cut);
		if ("wrong" in found) throw new PictureError("cut", found.wrong);
		const { turns, flip, ...rest } = found;
		// The part is in the picture as it lies; it is drawn as it will lie.
		let area = rest;
		for (let i = 0; i < (4 - turns) % 4; i++)
			area = turnAreaLeft(area, posed(picture, { turns: i % 2 ? 1 : 0, flip }));
		const pose: Pose = { turns, flip };
		if (flip) area = flipArea(area, posed(picture, pose));
		return await savePicture(picture, pose, area, "image");
	} finally {
		closePicture(picture);
	}
}
