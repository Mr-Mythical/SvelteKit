import { inflateSync } from 'node:zlib';

/** A palette PNG taken apart, for tests: its size, its palette and one palette index per pixel. */
export function decodePng(png: Uint8Array) {
	const view = new DataView(png.buffer, png.byteOffset);
	const chunks = new Map<string, Uint8Array>();
	for (let offset = 8; offset < png.length; ) {
		const length = view.getUint32(offset);
		const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
		chunks.set(type, png.subarray(offset + 8, offset + 8 + length));
		offset += 12 + length;
	}
	const width = view.getUint32(16);
	const palette = chunks.get('PLTE')!;
	/** Each row is a filter byte followed by one palette index per pixel. */
	const rows = inflateSync(chunks.get('IDAT')!);
	return {
		width,
		height: view.getUint32(20),
		colourType: png[25],
		palette,
		rows,
		/** Red, green and blue of a pixel. */
		colourAt(x: number, y: number): number[] {
			const index = rows[y * (width + 1) + 1 + x];
			return [...palette.subarray(index * 3, index * 3 + 3)];
		}
	};
}
