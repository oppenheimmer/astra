import { satelliteFrameWorker } from "./satellite-frame";

const handle = satelliteFrameWorker((frame, transfer) => self.postMessage(frame, { transfer }));
self.onmessage = (event: MessageEvent) => handle(event.data);
