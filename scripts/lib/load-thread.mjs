// One thread of the calibration under load (processors.mjs): it times the gate's fixed workload when it is told to, beside the others.
import { parentPort } from 'node:worker_threads';
import { createClock } from '../../apps/overlay/src/adapters/clock.ts';
import { measureCalibration } from '../../packages/config/testing/calibration.ts';

const { monoMs } = createClock();
parentPort?.once('message', () => {
  parentPort?.postMessage(measureCalibration(monoMs));
});
parentPort?.postMessage('ready');
