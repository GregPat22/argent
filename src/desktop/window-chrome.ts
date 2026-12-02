/**
 * The window buttons (close, minimise, zoom) drawn by macOS over the
 * window's top-left corner. Electron sets their origin; macOS 27 draws three
 * 16 px buttons 7 px apart, so they end 62 px to its right. Whatever sits on
 * the top row in the sidebar's rail mode starts one island gap after them
 * (ui/styles.css, `.app-shell.rail`).
 */
export const WINDOW_BUTTONS = { x: 28, y: 33, width: 62 } as const;
