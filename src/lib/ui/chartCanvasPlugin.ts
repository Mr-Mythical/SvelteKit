/**
 * Chart.js plugin that paints a rounded dark card behind the chart.
 *
 * Chart.js scales the context by the device pixel ratio before plugins draw,
 * so everything here is in CSS pixels: the size comes from chart.width and
 * chart.height, not from the canvas element, whose width and height are in
 * device pixels (twice the size on most phones and Macs).
 */
export const backgroundColorPlugin = {
	id: 'customBackgroundColor',
	beforeDraw: (chart: { ctx: CanvasRenderingContext2D; width: number; height: number }) => {
		const { ctx, width, height } = chart;
		const borderRadius = 20;
		const padding = 1;
		const lineWidth = 5;
		// Half the stroke lies outside the path, so the path is inset by that
		// much as well for all four edges to show in full.
		const inset = padding + lineWidth / 2;
		const right = width - inset;
		const bottom = height - inset;

		ctx.save();
		ctx.clearRect(0, 0, width, height);

		ctx.fillStyle = '#333333';
		ctx.strokeStyle = '#333333';
		ctx.lineWidth = lineWidth;

		ctx.beginPath();
		ctx.moveTo(inset + borderRadius, inset);
		ctx.lineTo(right - borderRadius, inset);
		ctx.quadraticCurveTo(right, inset, right, inset + borderRadius);
		ctx.lineTo(right, bottom - borderRadius);
		ctx.quadraticCurveTo(right, bottom, right - borderRadius, bottom);
		ctx.lineTo(inset + borderRadius, bottom);
		ctx.quadraticCurveTo(inset, bottom, inset, bottom - borderRadius);
		ctx.lineTo(inset, inset + borderRadius);
		ctx.quadraticCurveTo(inset, inset, inset + borderRadius, inset);
		ctx.closePath();

		ctx.fill();
		ctx.stroke();

		ctx.restore();
	}
};
