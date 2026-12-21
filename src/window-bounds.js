// Display work areas exclude taskbars and use Electron's device-independent pixels.
export function fitWindow(saved, area) {
  const size = (value, fallback, min, max) =>
    Math.min(max, Math.max(min, Number.isInteger(value) ? value : fallback));
  const width = size(saved?.width, 1280, 960, area.width);
  const height = size(saved?.height, 800, 600, area.height);
  const place = (value, origin, free) =>
    Number.isInteger(value) ? Math.min(origin + free, Math.max(origin, value)) : origin + Math.floor(free / 2);
  return {
    width, height,
    x: place(saved?.x, area.x, area.width - width),
    y: place(saved?.y, area.y, area.height - height),
    minWidth: Math.min(960, area.width),
    minHeight: Math.min(600, area.height),
  };
}
