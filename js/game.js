// What the shared files need to know about this game. The other game has its own version of this file.
export const NAME = 'Rackety';
export const KEY = 'rackety'; // starts the names of local storage entries and, in capitals, of the settings in config.js
export const DEV_PORT = 5178;
/** Tell the others at once when the page is put down. Here a quick look at another app shouldn’t show anybody as away. */
export const TELLS_LEAVING = false;
/** Files that only a background worker loads, so the page can't see for itself that they need updating. */
export const WORKER_FILES = ['review-worker.js', 'solver.js'];
