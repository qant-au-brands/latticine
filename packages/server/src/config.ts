import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

/** The folders the server and the import command work in, from the environment. */

/** The repository, which holds the shipped exchanges and instruments and the sample bars. */
export const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
/** The folders bar files are read from (LATTICINE_DATA, several joined as in PATH). */
export const dataDirs = (process.env.LATTICINE_DATA ?? path.join(root, 'fixtures/bars')).split(path.delimiter).filter(Boolean);
/** The user's exchanges, instruments and settings (LATTICINE_HOME). */
export const home = process.env.LATTICINE_HOME ?? path.join(os.homedir(), '.latticine');
/** The imported bars (LATTICINE_STORE, or `store` in the settings folder when that is not set or is empty). It can be large: 48 bytes for each bar. */
export const storeDir = process.env.LATTICINE_STORE || path.join(home, 'store');
/** The most bars one read gives (LATTICINE_READ_BARS), as it was written; not set or empty leaves the figure the server ships with. */
export const readBarsSetting = process.env.LATTICINE_READ_BARS || undefined;
