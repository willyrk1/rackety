// Works out the best moves away from the page, so it stays smooth.
import { bestMove } from './solver.js';

onmessage = ({ data }) => data.forEach((turn, i) => postMessage({ i, best: bestMove(turn) }));
