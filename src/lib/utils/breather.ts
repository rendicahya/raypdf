/**
 * For long work on the page's own thread: call the returned function between
 * steps, and every 40 ms or so it lets the browser draw a frame (the progress
 * shown, say) and respond before going on.
 */
export function breather(): () => Promise<void> {
  let lastYield = performance.now();
  return async () => {
    if (performance.now() - lastYield < 40) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
    lastYield = performance.now();
  };
}
