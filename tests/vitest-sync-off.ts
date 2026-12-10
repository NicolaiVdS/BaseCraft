import { setTestSynchronous } from '../src/main/db/file-format';

/** Setup file of every vitest worker: the write connections these tests open skip the disk flush of each commit (1 ms a write
 *  against 16 ms with synchronous=FULL). A test about crash safety or the pragma itself calls setTestSynchronous('FULL'). */
setTestSynchronous('OFF');
