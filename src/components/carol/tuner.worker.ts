/**
 * The worker the carol engine works out start phases in, ahead of play (see CarolEngine.startWorker()
 * and serveTuner() in synth.ts). carol.ts starts it on this module of its own, not on synth.ts, so that
 * no module the worker runs refers back to the worker.
 */

import { serveTuner, type TunerScope } from "./synth";

serveTuner(self as unknown as TunerScope);
